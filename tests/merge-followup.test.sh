#!/usr/bin/env bash
# kind: e2e
# 合并后的交接：PR 正文登记的待办、issue 上的清单评论和标签、机器人结果通知的依据 —— GitHub#656。
#
# 跑法：bash tests/merge-followup.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py，FAKE_GH_LISTS=1
# 打开 issue / PR 列表）+ 假 tmux，HOME 指向临时目录。每一轮都**真的**起 agent-poll.sh 子进程，
# 评论、标签、state.json 都从假 GitHub 和状态文件里读，不读源码。
#
# 这块错了的方向都不报错：
#   · 待办读错（代码块里的示例当成登记、格式不对当成没提）→ 人看不到该做的事
#   · 每个 PR 各发各的、或者只列最后一个 PR 的 → 前一个 PR 的待办从 issue 上消失
#   · 清理没成功就先发评论、翻标签 → 和主干「清理成功后才处理 issue」的顺序不一致
#   · 评论发出但读回不到时重发 → 同一份清单两条
#   · 维护者亲手关闭之后还一直列旧清单 / 被合并带关就算结束 → 清单要么永远不消失、要么提前消失
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_LISTS=1 FAKE_GH_REPO="example/mf"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
# 假 tmux：$FAKE_TMUX_BUSY 存在时，任何 session 都「在」且杀不掉 → cleanup-issue.sh 失败
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
if [ -n "${FAKE_TMUX_BUSY:-}" ] && [ -f "$FAKE_TMUX_BUSY" ]; then
    case "$1" in has-session) exit 0 ;; kill-session) exit 1 ;; capture-pane) exit 0 ;; esac
fi
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/gh" "$SANDBOX/bin/tmux"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}

W="$SANDBOX/run"; R="repos/example/mf"
fresh() {
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q -b main "$W/project" 2>/dev/null
    GD="$W/gh"; export FAKE_GH_DIR="$GD"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"
    export FAKE_TMUX_BUSY="$W/tmux-busy"
    CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/mf"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="mftest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
LABEL_PENDING_PR="pending/PR"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_DONE="Done"
# 本文件的用例按「托管关着」写（pending/merge 不算流程标签）；托管没写这一行就开（#691），这里明确关掉
LABEL_AUTOPILOT=""
POST_MERGE_RETROSPECTIVE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=0
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin"}' > "$GD/perms.json"; echo loop-bot > "$GD/me"
    echo '{"cleaned_prs":[],"cleaned_issues":[]}' > "$STATE"
}
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
mkissue() {   # <n> <labels_csv> <open|closed>
    jset items.json '.[$n] = {kind:"issue", state:$s, state_reason:(if $s == "closed" then "completed" else null end),
            title:"需求", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}' --arg n "$1" --arg s "$3"
    jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"
    jset events.json '.[$n] = [$l | split(",")[] | select(. != "") | {event:"labeled", label:{name:.}, actor:{login:"maint", type:"User"}, created_at:"2026-01-01T00:00:00Z"}]' \
        --arg n "$1" --arg l "$2"
}
mkmerged() {   # <n> <分支> <正文（"null" = 正文字段异常）> <合并时间> <labels_csv>
    jset items.json '.[$n] = {kind:"pr", state:"closed", merged:true, title:("PR " + $n), body:(if $b == "null" then null else $b end),
            merged_at:$t, merge_commit_sha:("c" * 40), user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z",
            head:{sha:"1111111111111111111111111111111111111111", ref:$r, repo:{full_name:"example/mf"}}, base:{ref:"main"}}' \
        --arg n "$1" --arg r "$2" --arg b "$3" --arg t "$4"
    jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$5"
}
close_by() {   # <issue> <账号> <时间> [commit]：issue 被关闭，记一条 closed 事件
    jset items.json '.[$n].state = "closed" | .[$n].state_reason = "completed"' --arg n "$1"
    jset events.json '.[$n] += [{event:"closed", actor:{login:$a, type:"User"}, created_at:$t, commit_id:(if $c == "" then null else $c end)}]' \
        --arg n "$1" --arg a "$2" --arg t "$3" --arg c "${4:-}"
}
tick() { : > "$CALLS"; env CODING_AGENT_CONFIG="$CONF" bash "$REPO_DIR/scripts/agent-poll.sh" >/dev/null 2>&1; }
labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
comments_of() { jq -r --arg n "$1" '[(.[$n] // [])[] | select(.body | contains("cavil-loop:merge-followup"))] | length' "$GD/comments.json"; }
last_comment() { jq -r --arg n "$1" '[(.[$n] // [])[] | select(.body | contains("cavil-loop:merge-followup"))] | last | .body // ""' "$GD/comments.json"; }
table_of() { printf '%s\n' "$1" | grep '^|'; }   # 评论里的表格行
has() { printf '%s' "$1" | grep -qF -- "$2" && echo yes || echo no; }

LIST=$'<!-- merge-followup:begin -->\n- 谁做：维护者 ｜ 做什么：在生产库执行 `migrate-x.sql` ｜ 怎么触发：部署完成后手动执行\n<!-- merge-followup:end -->'
LIST2=$'<!-- merge-followup:begin -->\n- 谁做：维护者 ｜ 做什么：人工验收登录页 ｜ 怎么触发：部署后打开页面\n<!-- merge-followup:end -->'
NONE='<!-- merge-followup:none -->'

echo "① Refs #N 的 PR 登记了待办，issue 开着 → 一条清单评论 + pending/human；PR 打 Done"
fresh
mkissue 10 "pending/PR" open
mkmerged 11 feature/issue-10 "Refs #10"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
tick
c=$(last_comment 10)
chk "issue 上一条清单评论" "$(comments_of 10)" 1
chk "评论里列出了待办原文" "$(has "$c" '在生产库执行 `migrate-x.sql`')" yes
chk "待办是一张四列表格，没有确认就没有「状态」列（GitHub#897）" "$(table_of "$c")" "$(printf '%s\n' \
    '| 序号 | 谁做 | 做什么 | 怎么触发 |' '| --- | --- | --- | --- |' '| 1 | 维护者 | 在生产库执行 `migrate-x.sql` | 部署完成后手动执行 |')"
chk "评论标题说还有待办" "$(has "$c" '还有 1 个 PR 的待办没确认做完')" yes
chk "issue 挂 pending/human + Done、摘 pending/PR" "$(labels_of 10)" "Done,pending/human"
chk "PR 打 Done、摘流程标签" "$(labels_of 11)" "Done"
chk "记为已清理" "$(jq -c '.cleaned_prs' "$STATE")" "[11]"
tick
chk "下一轮不重发" "$(comments_of 10)" 1

echo "② Closes #N 合并带关 issue、PR 有待办 → 评论写明已关闭但还有待办，Done + pending/human"
fresh
mkissue 20 "pending/PR" open
mkmerged 21 feature/issue-20 "Closes #20"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
close_by 20 loop-bot 2026-03-01T10:00:00Z cccc
tick
c=$(last_comment 20)
chk "issue 上一条清单评论" "$(comments_of 20)" 1
chk "评论写明已关闭、待办还没做完" "$(has "$c" '已关闭，但下面的待办还没确认做完')" yes
chk "issue 打 Done 并挂 pending/human 提醒" "$(labels_of 20)" "Done,pending/human"

echo "③ Closes #N 合并带关 issue、PR 写明没有待办 → 不发评论，只打 Done（与主干相同）"
fresh
mkissue 30 "pending/PR" open
mkmerged 31 feature/issue-30 "Closes #30"$'\n\n'"$NONE" 2026-03-01T10:00:00Z ""
close_by 30 loop-bot 2026-03-01T10:00:00Z cccc
tick
chk "不发评论" "$(comments_of 30)" 0
chk "issue 只打 Done" "$(labels_of 30)" "Done"
chk "PR 打 Done" "$(labels_of 31)" "Done"

echo "④ Refs #N、PR 没提待办 → 评论说没写，翻 pending/human"
fresh
mkissue 40 "pending/PR" open
mkmerged 41 feature/issue-40 "Refs #40" 2026-03-01T10:00:00Z ""
tick
c=$(last_comment 40)
chk "一条评论" "$(comments_of 40)" 1
chk "说 PR 没写合并后有没有待办" "$(has "$c" 'PR 没写合并后有没有待办')" yes
chk "挂 pending/human + Done" "$(labels_of 40)" "Done,pending/human"

echo "⑤ 写法不对 → 原文照搬进评论、标出来；代码块里的示例不算登记"
fresh
mkissue 50 "" open
mkmerged 51 feature/issue-50 "Refs #50"$'\n\n<!-- merge-followup:begin -->\n- 谁做：维护者 ｜ 做什么：\n<!-- merge-followup:end -->' 2026-03-01T10:00:00Z ""
mkissue 52 "" open
mkmerged 53 feature/issue-52 "Refs #52"$'\n\n```\n<!-- merge-followup:none -->\n```' 2026-03-01T10:00:00Z ""
mkissue 54 "" open
mkmerged 55 feature/issue-54 "Refs #54"$'\n\n正文段落\n\n    <!-- merge-followup:none -->' 2026-03-01T10:00:00Z ""
tick
c=$(last_comment 50)
chk "格式不对：评论标出写法不对" "$(has "$c" '待办的写法不对')" yes
chk "格式不对：原文照搬" "$(has "$c" '谁做：维护者 ｜ 做什么：')" yes
chk "格式不对：提示去 PR 核对" "$(has "$c" '完整正文见 PR #51')" yes
chk "代码块里的示例 → 算没提" "$(has "$(last_comment 52)" 'PR 没写合并后有没有待办')" yes
chk "缩进代码块里的示例（前有 4 格）→ 算没提（GitHub#675）" "$(has "$(last_comment 54)" 'PR 没写合并后有没有待办')" yes

echo "⑥ 同一 issue 先后合并两个 PR：第二条评论列全两个 PR 的待办；维护者亲手关闭后旧清单不再列"
fresh
mkissue 60 "" open
mkmerged 61 feature/issue-60 "Refs #60"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
tick
mkmerged 62 feature/issue-60 "Refs #60"$'\n\n'"$LIST2" 2026-03-02T10:00:00Z ""
tick
c=$(last_comment 60)
chk "两条评论（每次合并一条，第二条覆盖两个 PR）" "$(comments_of 60)" 2
chk "第二条仍列第一个 PR 的待办" "$(has "$c" 'migrate-x.sql')" yes
chk "第二条也列第二个 PR 的待办" "$(has "$c" '人工验收登录页')" yes
chk "第二条标出两个 PR" "$(has "$c" 'covers=61,62')" yes
close_by 60 maint 2026-03-03T10:00:00Z
mkmerged 63 feature/issue-60 "Refs #60"$'\n\n'"$NONE" 2026-03-04T10:00:00Z ""
tick
chk "维护者亲手关闭之后合并、写明没有待办的第三个 PR：不再发评论（旧清单已结束）" "$(comments_of 60)" 2
chk "issue 打 Done（关闭、没有待办 → 不挂提醒）" "$(labels_of 60)" "Done"
chk "前两个 PR 记为已结束" "$(jq -c '[.merge_followup.prs["61","62"].ended]' "$STATE")" '["yes","yes"]'
mkmerged 64 feature/issue-60 "Refs #60"$'\n\n'"$LIST2" 2026-03-05T10:00:00Z ""
tick
c=$(last_comment 60)
chk "之后再合并带待办的 PR：只列它自己的待办" "$(has "$c" '人工验收登录页')$(has "$c" 'migrate-x.sql')" "yesno"
chk "关着的 issue 挂上提醒" "$(labels_of 60)" "Done,pending/human"

echo "⑦ 清理失败：等清理成功之后评论和标签一起交付；等的轮次不算重试"
fresh
mkissue 70 "pending/PR" open
mkmerged 71 feature/issue-70 "Refs #70"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
touch "$W/tmux-busy"
tick; tick
chk "清理失败期间没有评论" "$(comments_of 70)" 0
chk "清理失败期间 issue 标签不动" "$(labels_of 70)" "pending/PR"
chk "清理失败期间 PR 不打 Done" "$(labels_of 71)" ""
chk "等的轮次不计重试" "$(jq -r '.merge_followup.targets["70"].tries // 0' "$STATE")" 0
rm -f "$W/tmux-busy"
tick
chk "清理成功后：一条评论" "$(comments_of 70)" 1
chk "清理成功后：pending/human + Done" "$(labels_of 70)" "Done,pending/human"
chk "清理成功后：PR Done" "$(labels_of 71)" "Done"

echo "⑧ 评论发出但调用报失败 → 下一轮按标记找到、不重发"
fresh
mkissue 80 "" open
mkmerged 81 feature/issue-80 "Refs #80"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
touch "$GD/F_post_comment_lost"
tick
rm -f "$GD/F_post_comment_lost"
tick
chk "只有一条评论" "$(comments_of 80)" 1
chk "标签收敛" "$(labels_of 80)" "Done,pending/human"

echo "⑨ 正文字段读不到、分支名认得出目标 → 清单里写「正文读不到」；补读到之后发新的完整评论"
fresh
mkissue 90 "" open
mkmerged 91 feature/issue-90 null 2026-03-01T10:00:00Z ""
tick
c=$(last_comment 90)
chk "评论写正文读不到" "$(has "$c" '正文读不到，有没有待办无法确认')" yes
chk "pending/human + Done" "$(labels_of 90)" "Done,pending/human"
jset items.json '.["91"].body = $b' --arg b "Refs #90"$'\n\n'"$LIST"
tick
c=$(last_comment 90)
chk "补读到后：新评论列出真实待办" "$(has "$c" 'migrate-x.sql')" yes
chk "补读到后：两条评论" "$(comments_of 90)" 2

echo "⑩ 迁移：主干旧的合并后标签条目 → 接管成记录，照新规则交接"
fresh
mkissue 100 "pending/PR" open
mkmerged 101 feature/issue-100 "Refs #100"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "Done"
echo '{"cleaned_prs":[101],"cleaned_issues":[],"merged_label_queue":{"100":{"pr":"101","tries":1}}}' > "$STATE"
tick
chk "旧条目已删" "$(jq -c '.merged_label_queue' "$STATE")" "{}"
chk "接管后发了清单评论" "$(comments_of 100)" 1
chk "issue 挂 pending/human + Done" "$(labels_of 100)" "Done,pending/human"

echo "⑪ 正文读不到、分支名也认不出属于哪个 issue → 不清理本机；30 轮后在 PR 本身上交人兜底"
fresh
mkmerged 111 chore/misc null 2026-03-01T10:00:00Z ""
tick
chk "第 1 轮：不清理、不记已清理" "$(jq -c '.cleaned_prs' "$STATE")/$(jq -r '.merge_followup.prs["111"].cleanup' "$STATE")" "[]/ended"
chk "第 1 轮：PR 上还没有兜底评论" "$(comments_of 111)" 0
for _ in $(seq 2 31); do tick; done
c=$(last_comment 111)
chk "30 轮后：PR 上一条兜底评论" "$(comments_of 111)" 1
chk "兜底评论写正文读不到、本机没清理" "$(has "$c" '正文读不到')/$(has "$c" '合并扫描没有为这个 PR 清理本机工作区')" "yes/yes"
chk "PR 挂 Done + pending/human" "$(labels_of 111)" "Done,pending/human"
chk "兜底送达记为是" "$(jq -r '.merge_followup.prs["111"].fb.sent' "$STATE")" true
tick
chk "之后不再重发" "$(comments_of 111)" 1

echo "⑫ 给机器人的结果评论（表 2）：只在证据齐全时写「需求已完成」"
nt() { printf '%s' "$1" | python3 -B "$REPO_DIR/scripts/merge_followup.py" notice | jq -r '"\(.row) \(.done)"'; }
B='"pr":"5","title":"t","base":"main","sha":"abc"'
chk "有待办 → 第 1 行，不写完成" "$(nt '{'"$B"',"conc":{"followups":true,"fu":[]},"own_s":"list","guard":false,"target_state":"closed","maintainer_closed":true}')" "1 false"
chk "有更早的正文读不到、兜底没送达 → 第 2 行" "$(nt '{'"$B"',"conc":{"followups":false,"fu":[]},"own_s":"none","guard":true,"target_state":"closed","maintainer_closed":true}')" "2 false"
chk "这个 PR 没提 → 第 3 行" "$(nt '{'"$B"',"conc":{"followups":false,"fu":[]},"own_s":"silent","guard":false,"target_state":"closed","maintainer_closed":true}')" "3 false"
chk "写明没有待办、维护者亲手关闭 → 第 4 行「需求已完成」" "$(nt '{'"$B"',"conc":{"followups":false,"fu":[]},"own_s":"none","guard":false,"target_state":"closed","maintainer_closed":true}')" "4 true"
chk "写明没有待办、被合并带关（不是维护者亲手关）→ 第 5 行" "$(nt '{'"$B"',"conc":{"followups":false,"fu":[]},"own_s":"none","guard":false,"target_state":"closed","maintainer_closed":false}')" "5 false"
chk "写明没有待办、目标还开着 → 第 5 行" "$(nt '{'"$B"',"conc":{"followups":false,"fu":[]},"own_s":"none","guard":false,"target_state":"open","maintainer_closed":false}')" "5 false"
chk "旧评论说过完成、现在不是完成 → 更正开头" "$(printf '%s' '{'"$B"',"conc":{"followups":true,"fu":[]},"own_s":"list","guard":false,"target_state":"open","correction":true}' | python3 -B "$REPO_DIR/scripts/merge_followup.py" notice | jq -r .body | head -1)" "## 更正：上一条『需求已完成』不准确"

echo "⑬ 关闭来源：PR 带关的关闭事件 commit_id 也是空的，只有 closer 为空才算维护者亲手关；读不到 closer = 判不了"
fresh
mkissue 130 "" open
mkmerged 131 feature/issue-130 "Refs #130"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
tick
# 维护者账号做的、但其实是别的 PR 带关的关闭（closer = PullRequest，commit_id 空）
jset items.json '.["130"].state = "closed" | .["130"].state_reason = "completed"'
jset events.json '.["130"] += [{event:"closed", actor:{login:"maint", type:"User"}, created_at:"2026-03-02T10:00:00Z", commit_id:null, closer:{"__typename":"PullRequest"}}]'
mkmerged 132 feature/issue-130 "Refs #130"$'\n\n'"$NONE" 2026-03-03T10:00:00Z ""
tick
chk "PR 带关（closer = PullRequest）→ 第一个 PR 的清单没结束、照列" "$(jq -r '.merge_followup.prs["131"].ended // "no"' "$STATE")/$(has "$(last_comment 130)" 'migrate-x.sql')" "no/yes"
fresh
mkissue 133 "" open
mkmerged 134 feature/issue-133 "Refs #133"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
tick
close_by 133 maint 2026-03-02T10:00:00Z
mkmerged 135 feature/issue-133 "Refs #133"$'\n\n'"$NONE" 2026-03-03T10:00:00Z ""
touch "$GD/F_graphql_closer"
tick
chk "关闭来源读不到 → 判不了，清单照列并注明无法确认" "$(jq -r '.merge_followup.prs["134"].ended // "no"' "$STATE")/$(has "$(last_comment 133)" '无法确认之后维护者是否亲手关闭过')" "no/yes"
rm -f "$GD/F_graphql_closer"
mkmerged 136 feature/issue-133 "Refs #133"$'\n\n'"$NONE" 2026-03-04T10:00:00Z ""
tick
chk "对照：同形的关闭、closer 为空（人亲手关）→ 记为已结束" "$(jq -r '.merge_followup.prs["134"].ended // "no"' "$STATE")" "yes"

echo "⑭ PR 自己的 Done 没写成 → 不算交接完成；下一轮只补标签、清单评论不重发"
fresh
mkissue 140 "pending/PR" open
mkmerged 141 feature/issue-140 "Refs #140"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
touch "$GD/F_post_label_Done"
tick
chk "第 1 轮：清单评论发了、PR 没 Done（先加 Done，失败就停，旧流程标签还在）、PR 记录没记已交接" "$(comments_of 140)/$(labels_of 141)/$(jq -r '.merge_followup.prs["141"].handed // "none"' "$STATE")" "1/pending/review/none"
rm -f "$GD/F_post_label_Done"
tick
chk "第 2 轮：PR 补上 Done、记已交接，评论仍只有一条" "$(comments_of 140)/$(labels_of 141)/$(jq -r '.merge_followup.prs["141"].handed // "none"' "$STATE")" "1/Done/1"

echo "⑮ 交接失败的目标：没有新合并、清理也没变化就一直停着；有新 PR 并进来才重新计数"
fresh
mkissue 150 "" open
mkmerged 151 feature/issue-150 "Refs #150"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
touch "$GD/F_issues_150"
tick
jq '.merge_followup.targets["150"] += {tries: 30, failed: "读不到", wake: false}' "$STATE" > "$STATE.t" && mv "$STATE.t" "$STATE"
rm -f "$GD/F_issues_150"
tick; tick
chk "失败之后两轮：没有评论、仍标着失败、次数不归零" "$(comments_of 150)/$(jq -r '.merge_followup.targets["150"].failed // "none"' "$STATE")/$(jq -r '.merge_followup.targets["150"].tries' "$STATE")" "0/读不到/30"
mkmerged 152 feature/issue-150 "Refs #150"$'\n\n'"$NONE" 2026-03-02T10:00:00Z ""
tick
chk "有新 PR 并进来 → 重新交接（覆盖两个 PR）" "$(comments_of 150)/$(has "$(last_comment 150)" 'covers=151,152')/$(jq -r '.merge_followup.targets["150"].failed // "none"' "$STATE")" "1/yes/none"

echo "⑯ 两次判定之间目标变了（挂上新一轮的流程标签）→ 这一轮零写入；下一轮按新状态交付"
fresh
mkissue 160 "pending/PR" open
mkmerged 161 feature/issue-160 "Refs #160"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
printf 'cd %q && jq %q labels.json > l.tmp && mv l.tmp labels.json\n' "$GD" '.["160"] += ["pending/review"]' > "$GD/hook_issues_160_comments_1"
tick
chk "这一轮：清单评论没发、issue 标签没被 daemon 写" "$(comments_of 160)/$(labels_of 160)" "0/pending/PR,pending/review"
chk "  → 到达性：hook 确实在两次判定之间跑了" "$([ -f "$GD/count_issues_160_comments" ] && echo ran || echo no)" "ran"
tick
chk "下一轮：按新状态发清单评论（写明新一轮在进行，标签不动）" "$(comments_of 160)/$(has "$(last_comment 160)" '已挂着新一轮的流程标签')/$(labels_of 160)" "1/yes/pending/PR,pending/review"

echo "⑰ 关闭来源的回答不完整（缺 closer 字段、closer 没有类型名）→ 判不了；回答里明确是 null 才算亲手关"
for shape in missing notype; do
    fresh
    mkissue 170 "" open
    mkmerged 171 feature/issue-170 "Refs #170"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
    tick
    jset items.json '.["170"].state = "closed" | .["170"].state_reason = "completed"'
    jset events.json '.["170"] += [{event:"closed", actor:{login:"maint", type:"User"}, created_at:"2026-03-02T10:00:00Z", commit_id:null, closer_shape:$s}]' --arg s "$shape"
    mkmerged 172 feature/issue-170 "Refs #170"$'\n\n'"$NONE" 2026-03-03T10:00:00Z ""
    tick
    chk "closer 回答 $shape → 没记结束、清单照列并注明无法确认" "$(jq -r '.merge_followup.prs["171"].ended // "no"' "$STATE")/$(has "$(last_comment 170)" '无法确认之后维护者是否亲手关闭过')" "no/yes"
done

echo "⑱ 分支最新提交和记录对不上（合并提交、分支名都一样）→ 不写"
fresh
mkissue 180 "" open
mkmerged 181 feature/issue-180 "Refs #180"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
touch "$GD/F_issues_180"
tick
rm -f "$GD/F_issues_180"
jset items.json '.["181"].head.sha = "9999999999999999999999999999999999999999"'
tick; tick
chk "现读 head.sha 和记录不同 → 零评论、日志写明对不上" "$(comments_of 180)/$(grep -c 'PR #181 现读的身份和记录对不上' "$W/state/poll.log")" "0/2"

echo "⑲ 合并之后有人给 PR 挂了流程标签（新一轮）→ PR 的标签不动，issue 照常交接"
fresh
mkissue 190 "" open
mkmerged 191 feature/issue-190 "Refs #190"$'\n\n'"$LIST" 2026-03-01T10:00:00Z ""
jset labels.json '.["191"] = ["pending/review"]'
jset events.json '.["191"] = [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-01T12:00:00Z"}]'
tick
chk "PR 标签原样、issue 有清单评论并翻 pending/human" "$(labels_of 191)/$(comments_of 190)/$(labels_of 190)" "pending/review/1/Done,pending/human"
chk "  → 交接照常收敛" "$(jq -r '.merge_followup.prs["191"].handed // "none"' "$STATE")" "1"

echo "⑳ 给 PR 加完 Done 之后有人挂上 pending/review → 写完读回用同一判定认出新一轮：不摘它，记让位，交接收敛"
fresh
mkissue 200 "" open
mkmerged 201 feature/issue-200 "Refs #200"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/merge"
printf 'cd %q && jq %q labels.json > l.tmp && mv l.tmp labels.json && jq %q events.json > e.tmp && mv e.tmp events.json\n' "$GD" \
    '.["201"] += ["pending/review"]' '.["201"] += [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:00Z"}]' \
    > "$GD/hook_after_POST_issues_201_labels_1"
tick
chk "PR 标签：Done + 别人挂的都留着；记让位、交接收敛、清单一条" "$(labels_of 201)/$(jq -r '.merge_followup.prs["201"].pr_superseded // false' "$STATE")/$(jq -r '.merge_followup.prs["201"].handed // "none"' "$STATE")/$(comments_of 200)" "Done,pending/merge,pending/review/true/1/1"
chk "  → 到达性：日志写明新一轮" "$(grep -c 'PR #201 合并之后又挂上了流程标签' "$W/state/poll.log")" "1"

echo "㉑ PR 上的流程标签找不到「加上」它的事件 → 判不了，PR 标签不动、不算交接完成；事件补齐后照常收敛"
fresh
mkissue 210 "" open
mkmerged 211 feature/issue-210 "Refs #210"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
touch "$GD/nosynth_211"
jset events.json '.["211"] = [{event:"merged", actor:{login:"maint", type:"User"}, created_at:"2026-03-01T10:00:00Z"}]'
tick; tick
chk "两轮：PR 标签原样、没记已交接、日志写明判不了" "$(labels_of 211)/$(jq -r '.merge_followup.prs["211"].handed // "none"' "$STATE")/$([ "$(grep -c 'PR #211 有流程标签判不了是谁、什么时候挂的' "$W/state/poll.log")" -ge 2 ] && echo yes)" "pending/review/none/yes"
jset events.json '.["211"] = [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-02-28T10:00:00Z"}, {event:"merged", actor:{login:"maint", type:"User"}, created_at:"2026-03-01T10:00:00Z"}]'
tick
chk "事件补齐（合并之前挂的）→ 摘掉、打 Done、交接收敛" "$(labels_of 211)/$(jq -r '.merge_followup.prs["211"].handed // "none"' "$STATE")" "Done/1"

echo "㉒ 加上流程标签的事件缺时间 → 读不全，PR 标签不动"
fresh
mkissue 220 "" open
mkmerged 221 feature/issue-220 "Refs #220"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
jset events.json '.["221"] = [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:""}]'
tick; tick
chk "两轮：PR 标签原样、没记已交接" "$(labels_of 221)/$(jq -r '.merge_followup.prs["221"].handed // "none"' "$STATE")" "pending/review/none"
chk "  → 到达性：确实读不全（日志）" "$([ "$(grep -c 'PR #221 的标签或标签事件读不全' "$W/state/poll.log")" -ge 2 ] && echo yes)" "yes"

echo "㉓ 两步写之间同名标签被摘掉又挂回去（标签集合不变）→ 停手；下一轮认出是新一轮，不摘它"
fresh
mkissue 230 "" open
mkmerged 231 feature/issue-230 "Refs #230"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
printf 'cd %q && jq %q events.json > e.tmp && mv e.tmp events.json\n' "$GD" \
    '.["231"] += [{event:"unlabeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:00Z"}, {event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:01Z"}]' \
    > "$GD/hook_after_POST_issues_231_labels_1"
tick
chk "这一轮：只加了 Done 就停手，pending/review 还在、没记已交接" "$(labels_of 231)/$(jq -r '.merge_followup.prs["231"].handed // "none"' "$STATE")" "Done,pending/review/none"
chk "  → 到达性：日志写明两次写之间被改" "$(grep -c 'PR #231 的标签在两次写之间被人改了' "$W/state/poll.log")" "1"
tick
chk "下一轮：重挂的 pending/review 是合并之后挂的 → 不动，交接收敛" "$(labels_of 231)/$(jq -r '.merge_followup.prs["231"].handed // "none"' "$STATE")" "Done,pending/review/1"

echo "㉔ 交接目标是 PR 本身、写了一半（加了 Done、摘旧标签失败）→ 下一轮接着摘旧标签，最后才挂提醒，收尾"
fresh
mkmerged 241 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
touch "$GD/F_delete_labels"
tick
chk "第 1 轮：加了 Done、旧标签摘不掉、提醒还没挂（它总是最后一步）、没记已交接" "$(labels_of 241)/$(jq -r '.merge_followup.prs["241"].handed // "none"' "$STATE")" "Done,pending/review/none"
rm -f "$GD/F_delete_labels"
tick
chk "第 2 轮：摘掉旧标签、挂上提醒、交接收敛、没记让位" "$(labels_of 241)/$(jq -r '.merge_followup.prs["241"].handed // "none"' "$STATE")/$(jq -r '.merge_followup.prs["241"].pr_superseded // false' "$STATE")" "Done,pending/human/1/false"

echo "㉖ 合并之后另一轮用同一个写入账号给 PR 挂了 pending/human（这次交接不要提醒）→ 新一轮，PR 标签一个不动"
fresh
mkissue 260 "" open
mkmerged 261 feature/issue-260 "Refs #260"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review,pending/human"
jset events.json '.["261"] = [{event:"labeled", label:{name:"pending/human"}, actor:{login:"loop-bot", type:"Bot"}, created_at:"2026-03-02T00:00:00Z"}]'
tick
chk "PR 标签原样（提醒和旧标签都在、没打 Done）、记为新一轮、issue 照常交接" "$(labels_of 261)/$(jq -r '.merge_followup.prs["261"].pr_superseded // false' "$STATE")/$(comments_of 260)" "pending/human,pending/review/true/1"
chk "  → 到达性：日志写明合并之后又挂上了流程标签" "$(grep -c 'PR #261 合并之后又挂上了流程标签' "$W/state/poll.log")" "1"

echo "㉗ 最后一步挂上提醒后读不回 → 本轮不记完成；下一轮认出 PR 已是最终状态，不再写、交接收敛"
fresh
mkmerged 271 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
printf 'touch %q\n' "$GD/F_issues_271_events" > "$GD/hook_after_POST_issues_271_labels_2"
tick
chk "第 1 轮：Done、提醒挂上了、旧标签摘了、没记完成" "$(labels_of 271)/$(jq -r '.merge_followup.prs["271"].handed // "none"' "$STATE")" "Done,pending/human/none"
rm -f "$GD/F_issues_271_events"
tick
chk "第 2 轮：交接收敛、没记让位、这一轮没有任何标签写入" "$(jq -r '.merge_followup.prs["271"].handed // "none"' "$STATE")/$(jq -r '.merge_followup.prs["271"].pr_superseded // false' "$STATE")/$(grep -c 'issues/271/labels' "$CALLS")" "1/false/0"
chk "  → 到达性：这一轮读了 PR 的事件" "$(grep -c 'issues/271/events' "$CALLS" | awk '{print ($1>0)?"yes":"no"}')" "yes"

echo "㉘ 挂上提醒和读回之间，同一账号把它摘掉又挂回 → 结果仍是最终状态，交接收敛；摘旧标签之前它被重挂则另算（㉙）"
fresh
mkmerged 281 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
printf 'cd %q && jq %q events.json > e.tmp && mv e.tmp events.json\n' "$GD" \
    '.["281"] += [{event:"unlabeled", label:{name:"pending/human"}, actor:{login:"loop-bot", type:"Bot"}, created_at:"2026-03-02T00:00:00Z"}, {event:"labeled", label:{name:"pending/human"}, actor:{login:"loop-bot", type:"Bot"}, created_at:"2026-03-02T00:00:01Z"}]' \
    > "$GD/hook_after_POST_issues_281_labels_2"
tick
chk "标签是最终状态、交接收敛" "$(labels_of 281)/$(jq -r '.merge_followup.prs["281"].handed // "none"' "$STATE")" "Done,pending/human/1"

echo "㉙ 写入账号在合并后挂的提醒、但旧流程标签还在（交接自己的写法不会留下这种状态）→ 新一轮，标签一个不动"
fresh
mkmerged 291 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review,pending/human"
jset events.json '.["291"] = [{event:"labeled", label:{name:"pending/human"}, actor:{login:"loop-bot", type:"Bot"}, created_at:"2026-03-02T00:00:00Z"}]'
tick
chk "PR 标签原样、没打 Done、记为新一轮" "$(labels_of 291)/$(jq -r '.merge_followup.prs["291"].pr_superseded // false' "$STATE")" "pending/human,pending/review/true"

echo "㉚ 读不出写入账号时，合并后挂上的提醒判不了 → 不记让位、不记完成、标签不动；读得出之后照常判"
fresh
mkissue 300 "" open
mkmerged 301 feature/issue-300 "Refs #300"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review,pending/human"
jset events.json '.["301"] = [{event:"labeled", label:{name:"pending/human"}, actor:{login:"loop-bot", type:"Bot"}, created_at:"2026-03-02T00:00:00Z"}]'
# 清单评论照常发完；到给 PR 收尾标签、读它的事件那一刻起，写入账号读不出
printf 'touch %q\n' "$GD/F_user" > "$GD/hook_issues_301_events_1"
tick
chk "清单评论照常发了；PR 标签原样、没记让位、没记完成" "$(comments_of 300)/$(labels_of 301)/$(jq -r '.merge_followup.prs["301"].pr_superseded // false' "$STATE")/$(jq -r '.merge_followup.prs["301"].handed // "none"' "$STATE")" "1/pending/human,pending/review/false/none"
chk "  → 到达性：日志写明判不了" "$(grep -c 'PR #301 有流程标签判不了是谁' "$W/state/poll.log")" "1"
rm -f "$GD/F_user"
tick
chk "对照：读得出写入账号 → 认出新一轮，标签仍不动" "$(labels_of 301)/$(jq -r '.merge_followup.prs["301"].pr_superseded // false' "$STATE")" "pending/human,pending/review/true"

echo "㉛ PR 的标签历史很长（流程标签事件超过一个命令行参数的上限）→ 照常收尾"
fresh
mkmerged 311 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
# 真 GitHub 的事件接口只给最早 310 条（GitHub#870），每条带完整的账号信息、约 1.5 KB；这里 300 条、每条撑到约 500 字节
echo 310 > "$GD/events_cap"
jset events.json '.["311"] = [range(0; 300) | {event: (if . % 2 == 0 then "labeled" else "unlabeled" end), label:{name:"pending/agent"}, actor:{login:"maint", type:"User", url:("https://api.github.com/users/maint" + ("/x" * 220))}, created_at:"2026-02-01T00:00:00Z"}]'
chk "  → 前提：事件记录本身超过 128 KB" "$(jq -c '.["311"]' "$GD/events.json" | wc -c | awk '{print ($1>131072)?"yes":"no"}')" "yes"
tick
chk "Done、提醒、交接收敛" "$(labels_of 311)/$(jq -r '.merge_followup.prs["311"].handed // "none"' "$STATE")" "Done,pending/human/1"

echo "㉜ 最后一步挂上提醒后，事件记录一时还没有这条「加上」（读回能看到标签）→ 本轮不记完成；事件出现后下一轮收敛"
fresh
mkmerged 321 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
# 事件按夹具原样给（不补），挂上提醒之后的那次读回把它那条事件藏起来（标签照样挂着）
touch "$GD/nosynth_321"
jset events.json '.["321"] = [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-02-01T00:00:00Z"}]'
printf 'cd %q && jq %q events.json > e.tmp && mv e.tmp events.json\n' "$GD" \
    '.["321"] = [(.["321"] // [])[] | select(.event != "labeled" or .label.name != "pending/human")]' > "$GD/hook_issues_321_events_7"
tick
chk "第 1 轮：标签已是 Done + 提醒、没记完成、没记让位" "$(labels_of 321)/$(jq -r '.merge_followup.prs["321"].handed // "none"' "$STATE")/$(jq -r '.merge_followup.prs["321"].pr_superseded // false' "$STATE")" "Done,pending/human/none/false"
chk "  → 到达性：日志写明挂完读不到这次的记录" "$(grep -c 'PR #321 挂完提醒还读不到这次挂上的记录' "$W/state/poll.log")" "1"
jset events.json '.["321"] += [{event:"labeled", label:{name:"pending/human"}, actor:{login:"loop-bot", type:"Bot"}, created_at:"2026-03-05T00:00:00Z"}]'
tick
chk "第 2 轮：事件齐了 → 收尾完成、零次标签写入" "$(jq -r '.merge_followup.prs["321"].handed // "none"' "$STATE")/$(jq -r '.merge_followup.prs["321"].pr_superseded // false' "$STATE")/$(grep -c 'issues/321/labels' "$CALLS")" "1/false/0"

echo "㉝ 挂上提醒之后、读回之前，维护者把它摘掉又挂上 → 读回认出新一轮：记让位，不当成交接自己的收尾"
fresh
mkmerged 331 chore/no-issue "改了点东西"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
printf 'cd %q && jq %q events.json > e.tmp && mv e.tmp events.json\n' "$GD" \
    '.["331"] += [{event:"unlabeled", label:{name:"pending/human"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:00Z"}, {event:"labeled", label:{name:"pending/human"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:01Z"}]' \
    > "$GD/hook_after_POST_issues_331_labels_2"
tick
chk "标签 Done + 提醒；记让位；兜底不涉及；交接收敛" "$(labels_of 331)/$(jq -r '.merge_followup.prs["331"].pr_superseded // false' "$STATE")/$(jq -r '.merge_followup.prs["331"].handed // "none"' "$STATE")" "Done,pending/human/true/1"
chk "  → 到达性：日志写明新一轮" "$(grep -c 'PR #331 合并之后又挂上了流程标签' "$W/state/poll.log")" "1"

echo "㉞ 写完读回时 PR 的来源仓库变了、同时有人挂上新流程标签 → 先认身份：不记让位、不记处理；下一轮身份对不上也不写"
fresh
mkissue 340 "" open
mkmerged 341 feature/issue-340 "Refs #340"$'\n\n'"$LIST" 2026-03-01T10:00:00Z "pending/review"
printf 'cd %q && jq %q items.json > i.tmp && mv i.tmp items.json && jq %q labels.json > l.tmp && mv l.tmp labels.json && jq %q events.json > e.tmp && mv e.tmp events.json\n' "$GD" \
    '.["341"].head.repo.full_name = "someone/fork"' '.["341"] += ["pending/agent"]' \
    '.["341"] += [{event:"labeled", label:{name:"pending/agent"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:00Z"}]' \
    > "$GD/hook_DELETE_issues_341_labels_1"
tick
chk "这一轮：没记让位、没记标签已处理、没记交接完成" "$(jq -r '.merge_followup.prs["341"].pr_superseded // false' "$STATE")/$(jq -r '.merge_followup.prs["341"].pr_labeled // false' "$STATE")/$(jq -r '.merge_followup.prs["341"].handed // "none"' "$STATE")" "false/false/none"
chk "  → 到达性：日志写明读回身份对不上" "$(grep -c 'PR #341 写完读回的身份和写前对不上' "$W/state/poll.log")" "1"
cp "$GD/labels.json" "$W/l1"
tick
chk "下一轮：身份和记录对不上，标签不动、仍没记让位" "$(cmp -s "$GD/labels.json" "$W/l1" && echo same)/$(jq -r '.merge_followup.prs["341"].pr_superseded // false' "$STATE")" "same/false"

echo "㉟ 兜底时 PR 上有新一轮的流程标签 → 标签不动、不算送达，留在兜底队列；新一轮标签摘掉后送达"
fresh
mkmerged 351 chore/misc null 2026-03-01T10:00:00Z ""
jset labels.json '.["351"] = ["pending/review"]'
jset events.json '.["351"] = [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:00Z"}]'
for _ in $(seq 1 31); do tick; done
chk "31 轮后：兜底评论一条、PR 标签原样、没记送达" "$(comments_of 351)/$(labels_of 351)/$(jq -r '.merge_followup.prs["351"].fb.sent // false' "$STATE")" "1/pending/review/false"
tick
chk "再一轮：仍在兜底队列里重试（读了 PR 事件），零次标签写入" "$(grep -c 'issues/351/events' "$CALLS" | awk '{print ($1>0)?"yes":"no"}')/$(grep -c 'issues/351/labels' "$CALLS")" "yes/0"
jset labels.json '.["351"] = []'
jset events.json '.["351"] += [{event:"unlabeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-03T00:00:00Z"}]'
tick
chk "新一轮标签摘掉后：Done + 提醒、记送达、评论仍一条" "$(labels_of 351)/$(jq -r '.merge_followup.prs["351"].fb.sent // false' "$STATE")/$(comments_of 351)" "Done,pending/human/true/1"

echo "㊱ 兜底被新一轮挡住 → 不记 PR 标签已处理；之后新一轮标签摘掉、正文补读到指向关联 issue → 正式交接真的给 PR 收尾"
fresh
mkissue 360 "" open
mkmerged 361 chore/misc null 2026-03-01T10:00:00Z ""
jset labels.json '.["361"] = ["pending/review"]'
jset events.json '.["361"] = [{event:"labeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-02T00:00:00Z"}]'
for _ in $(seq 1 31); do tick; done
chk "兜底被挡：PR 标签原样、没记送达、没记 PR 标签已处理" "$(labels_of 361)/$(jq -r '.merge_followup.prs["361"].fb.sent // false' "$STATE")/$(jq -r '.merge_followup.prs["361"].pr_labeled // false' "$STATE")" "pending/review/false/false"
# 正文 30 轮之后每 30 轮补读一次：跑到补读那一轮的前一轮，再同时摘掉新一轮标签、让正文恢复（兜底来不及先送达）
for _ in $(seq 1 30); do [ $(( ($(jq -r '.merge_followup.round // 0' "$STATE") + 1) % 30 )) -eq 0 ] && break; tick; done
jset labels.json '.["361"] = []'
jset events.json '.["361"] += [{event:"unlabeled", label:{name:"pending/review"}, actor:{login:"maint", type:"User"}, created_at:"2026-03-03T00:00:00Z"}]'
jset items.json '.["361"].body = ("Refs #360\n\n" + $l)' --arg l "$LIST"
tick
chk "正文补读到后：issue 一条清单、PR 真的打上 Done、交接完成" "$(comments_of 360)/$(labels_of 361)/$(jq -r '.merge_followup.prs["361"].handed // "none"' "$STATE")" "1/Done/1"

echo "㊲ 哪一行算标记：缩进代码块、列表续行、围栏配对（GitHub#675；直接调真实读法 merge_followup_parse）"
mfp() {   # <正文（printf 格式）> → 读法结果里的 s
    printf -- "$1" | (source "$REPO_DIR/scripts/_merge_followup.sh" && merge_followup_parse) | jq -r '.s'
}
MN='<!-- merge-followup:none -->'; F3='```'; F4='````'
chk "段落、空行、前有 4 格的标记 → 没提" "$(mfp "正文段落\n\n    $MN\n")" silent
chk "前有 3 格的标记 → 明确无待办" "$(mfp "   $MN\n")" none
chk "制表符开头的标记 → 没提" "$(mfp "\t$MN\n")" silent
chk "列表项下一行前有 2 格（续行）→ 明确无待办" "$(mfp "- 合并后：\n  $MN\n")" none
chk "列表项下一行前有 4 格（续行）→ 明确无待办" "$(mfp "- 合并后：\n    $MN\n")" none
chk "列表项、空行、前有 6 格（列表项里的缩进代码块）→ 没提" "$(mfp "- 示例：\n\n      $MN\n")" silent
chk "列表在顶格段落处结束后，前有 4 格 → 没提" "$(mfp "- 一项\n\n段落\n\n    $MN\n")" silent
chk "前有 4 格的 $F3 不开围栏：之后真围栏里的标记 → 没提" "$(mfp "段落\n\n    $F3\n\n$F3\n$MN\n$F3\n")" silent
chk "$F4 围栏里有一行 $F3 → 标记仍在围栏里，没提" "$(mfp "$F4\n$F3\n$MN\n$F4\n")" silent
chk "$F3 围栏里有一行 ~~~ → 没提" "$(mfp "$F3\n~~~\n$MN\n$F3\n")" silent
chk "$F3 围栏里有一行 ${F3}md → 没提" "$(mfp "$F3\n${F3}md\n$MN\n$F3\n")" silent
chk "用不短于开头的同种符号关上之后 → 标记照常算" "$(mfp "$F4\n$F3\n$F4\n$MN\n")" none
chk "四层列表，最内层下前有 8 格（续行）→ 明确无待办" "$(mfp "- 外层\n  - 中层\n    - 内层\n      - 更内层\n        $MN\n")" none
chk "同一四层列表，空行后前有 12 格（最内层里的缩进代码块）→ 没提" "$(mfp "- 外层\n  - 中层\n    - 内层\n      - 更内层\n\n            $MN\n")" silent
chk "两层列表、空行后退回外层段落，再前有 6 格 → 没提" "$(mfp "- 外\n  - 中\n\n  退回外层\n\n      $MN\n")" silent
chk "列表项里的围栏中有一行像列表项，不改列表层：之后前有 6 格 → 没提" "$(mfp "- 项\n\n  $F3\n  - 假项\n  $F3\n\n      $MN\n")" silent
chk "缩进代码块里贴了 begin…end 示例、正文另有顶格标记 → 明确无待办" \
    "$(mfp "说明：\n\n    <!-- merge-followup:begin -->\n    - 谁做：x ｜ 做什么：y ｜ 怎么触发：z\n    <!-- merge-followup:end -->\n\n$MN\n")" none
# 代码复审第 1 轮问题 1–3：列表项同一行开围栏、空列表项遇空行结束、列表结束时它里面的围栏一起结束（各配一条对照）
chk "列表项同一行开围栏（- \`\`\`）→ 标记在围栏里，没提" "$(mfp "- $F3\n  $MN\n  $F3\n")" silent
chk "有序列表项同一行开围栏 → 没提" "$(mfp "1. $F3\n   $MN\n   $F3\n")" silent
chk "嵌套列表项同一行开围栏（- - \`\`\`）→ 没提" "$(mfp "- - $F3\n    $MN\n    $F3\n")" silent
chk "空列表项、空行、前有 4 格 → 列表已结束，缩进代码块，没提" "$(mfp "-\n\n    $MN\n")" silent
chk "对照：非空列表项、空行、前有 4 格 → 列表续行，明确无待办" "$(mfp "- a\n\n    $MN\n")" none
chk "对照：空列表项下一行就是续行 → 明确无待办" "$(mfp "-\n  $MN\n")" none
chk "列表里开的围栏没关、列表在顶格行结束 → 围栏随之结束，顶格标记算数" "$(mfp "- item\n\n  $F3\n\n$MN\n")" none
chk "对照：同样的围栏里、仍在列表项中的标记 → 没提" "$(mfp "- item\n\n  $F3\n\n  $MN\n")" silent
# 和 Markdown 解析器对拍时找出的同一类边界（列表在哪里结束）
chk "列表项里的围栏关上后，缩进不够的段落不是懒续行：列表结束，之后前有 6 格 → 没提" \
    "$(mfp "  - b\n    $F3\n    $F3\n  段落\n      $MN\n")" silent
chk "段落下一行的「-」是标题下划线，不是列表项：之后制表符开头 → 没提" "$(mfp "段落\n-\n\t$MN\n")" silent
chk "分隔线（- - -）不是嵌套列表：之后前有 4 格 → 没提" "$(mfp "- - -\n    $MN\n")" silent
chk "引用打断列表：引用之后前有 4 格 → 没提" "$(mfp "- a\n> q\n    $MN\n")" silent
chk "引用里的段落不挡列表项：「> q」下一行的「2. a」开新列表，它下面前有 3 格的标记算数" "$(mfp "> q\n2. a\n   $MN\n")" none
# 代码复审第 2 轮问题 5–6：列表符号后的空格、制表符按同一套列数算；标题不算开着的段落（各配对照）
chk "「- 空格 制表符 \`\`\`」开围栏 → 没提" "$(mfp "- \t$F3\n    $MN\n    $F3\n")" silent
chk "「-制表符\`\`\`」开围栏 → 没提" "$(mfp "-\t$F3\n    $MN\n    $F3\n")" silent
chk "「1.制表符 空格 \`\`\`」开围栏 → 没提" "$(mfp "1.\t $F3\n     $MN\n     $F3\n")" silent
chk "「- 空格 制表符 空格 制表符」后的围栏（超过 4 格是代码）→ 没提" "$(mfp "- \t \t$F3\n        $MN\n")" silent
chk "列表符号后空 6 格再写标记（列表项里的缩进代码）→ 没提" "$(mfp "-      $MN\n")" silent
chk "对照：列表符号后一个制表符再写文字，下一行对齐续行 → 明确无待办" "$(mfp "-\t说明\n    $MN\n")" none
chk "标题下一行「2. a」开新列表，它下面前有 4 格的标记 → 明确无待办" "$(mfp "# heading\n2. a\n    $MN\n")" none
chk "标题下划线（===）之后的「2. a」同样开新列表 → 明确无待办" "$(mfp "段落\n===\n2. a\n    $MN\n")" none
chk "对照：普通段落下一行的「2. a」仍是段落文字，前有 4 格的标记是续行 → 没提" "$(mfp "段落\n2. a\n    $MN\n")" silent
LST=$(printf -- '<!-- merge-followup:begin -->\n- 谁做：维护者 ｜ 做什么：跑 a ｜ 怎么触发：部署后\n  续行说明\n<!-- merge-followup:end -->\n' \
      | (source "$REPO_DIR/scripts/_merge_followup.sh" && merge_followup_parse) | jq -c '[.s, .items]')
chk "清单项下有缩进续行 → 清单，续行并进条目" "$LST" '["list",["谁做：维护者 ｜ 做什么：跑 a ｜ 怎么触发：部署后 续行说明"]]'

echo "㊳ 合并前逐项执行确认通过真实 poll 路径带到 issue；核验和验收不代判"
fresh
mkissue 380 "pending/PR" open
ACKLIST=$'<!-- merge-followup:begin -->\n- 谁做：维护者 ｜ 做什么：执行 `migration.sql`，再执行 `verify.sql` 核验 ｜ 怎么触发：合并后\n- 谁做：维护者 ｜ 做什么：请用户验收并关闭 issue ｜ 怎么触发：迁移后\n<!-- merge-followup:end -->'
mkmerged 381 feature/issue-380 "Refs #380"$'\n\n'"$ACKLIST" 2026-03-01T10:00:00Z ""
jset comments.json '."381" = [{id:900, body:"已执行：`migration.sql`", user:{login:"maint",type:"User"},
    created_at:"2026-03-01T09:59:54Z", updated_at:"2026-03-01T09:59:54Z",
    html_url:"https://github.com/example/mf/pull/381#issuecomment-900"}]'
tick
c=$(last_comment 380)
chk "有确认才多一列「状态」：确认的那行带动作，没确认的写待确认" "$(table_of "$c")" "$(printf '%s\n' \
    '| 序号 | 谁做 | 做什么 | 怎么触发 | 状态 |' '| --- | --- | --- | --- | --- |' \
    '| 1 | 维护者 | 执行 `migration.sql`，再执行 `verify.sql` 核验 | 合并后 | 维护者[确认执行](https://github.com/example/mf/pull/381#issuecomment-900)：`migration.sql`；仅确认此动作，其余步骤与核验仍待确认 |' \
    '| 2 | 维护者 | 请用户验收并关闭 issue | 迁移后 | 待确认 |')"
chk "执行确认及来源跟随清单" "$(has "$c" '确认执行](https://github.com/example/mf/pull/381#issuecomment-900)')" yes
chk "不把执行当成核验通过" "$(has "$c" '仅确认此动作，其余步骤与核验仍待确认')" yes
chk "用户验收仍列出、issue 未关闭" "$(has "$c" '请用户验收并关闭 issue')/$(jq -r '."380".state' "$GD/items.json")" yes/open
tick
chk "带确认的清单同样不重发" "$(comments_of 380)" 1

echo "㊴ 执行确认读不到（PR 评论读失败 / 回复人的权限查不清）= 不知道，本轮不交接；读回来后带着确认交接"
for mode in comments perm; do
    fresh
    mkissue 390 "pending/PR" open
    mkmerged 391 feature/issue-390 "Refs #390"$'\n\n'"$ACKLIST" 2026-03-01T10:00:00Z ""
    jset comments.json '."391" = [{id:910, body:"看起来不错", user:{login:"bystander",type:"User"},
        created_at:"2026-03-01T09:00:00Z", updated_at:"2026-03-01T09:00:00Z", html_url:"https://github.com/example/mf/pull/391#issuecomment-910"},
        {id:911, body:"已执行：`migration.sql`", user:{login:"maint",type:"User"},
        created_at:"2026-03-01T09:59:54Z", updated_at:"2026-03-01T09:59:54Z", html_url:"https://github.com/example/mf/pull/391#issuecomment-911"}]'
    if [ "$mode" = comments ]; then touch "$GD/F_issues_391_comments"; else jset perms.json '.maint = "weird"'; fi
    tick
    chk "$mode 读不到：不发清单、记一次没交接成" "$(comments_of 390)/$(jq -r '.merge_followup.targets["390"].tries // 0' "$STATE")" "0/1"
    chk "$mode 读不到：这一轮确实读过 PR 评论" "$(grep -c 'issues/391/comments' "$CALLS" | awk '{print ($1 > 0) ? "read" : "none"}')" read
    rm -f "$GD/F_issues_391_comments"; jset perms.json '.maint = "admin"'
    tick
    c=$(last_comment 390)
    chk "$mode 读回来：清单带着确认发出，只此一条" "$(comments_of 390)/$(has "$c" 'pull/391#issuecomment-911')" 1/yes
    chk "$mode 读回来：只给「已执行」回复的作者查权限" "$(grep -c 'collaborators/bystander' "$CALLS")/$(grep -c 'collaborators/maint' "$CALLS" | awk '{print ($1 > 0) ? "asked" : "none"}')" 0/asked
done

# The real incident is deliberately ambiguous: one bare reply after migration + verify + acceptance.
if python3 -B - "$REPO_DIR" <<'PYTEST'
import copy
import importlib.util
import sys
spec = importlib.util.spec_from_file_location("mf", sys.argv[1] + "/scripts/merge_followup.py")
mf = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mf)
item = "谁做：维护者 ｜ 做什么：执行 `supabase/migrations/pr1985.sql`，再执行 `supabase/verify/pr1985.verify.sql` 确认全部通过 ｜ 怎么触发：合并后"
accept = "谁做：维护者 ｜ 做什么：请用户刷新确认，然后关闭 issue ｜ 怎么触发：上一项完成"
rec = dict(pr="1985", s="list", items=[item, accept], merged_at="2026-12-05T05:39:11Z")
c = dict(id=7432783256, body="已执行", user=dict(login="owner", type="User"),
         created_at="2026-12-05T05:39:05Z", updated_at="2026-12-05T05:39:05Z",
         html_url="https://github.com/example/repo/pull/1985#issuecomment-7432783256")
d = dict(record=rec, comments=[c], writers=dict(owner=True), bots=["loop"])
assert mf.confirmations(d) == {}  # real six-second-before-merge acknowledgement has no scope
c["body"] = "已执行：`supabase/migrations/pr1985.sql`"
found = mf.confirmations(d)
assert list(found) == ["0"] and found["0"][0]["full"] is False
section = mf._section(dict(rec, confirmations=found))
assert "仅确认此动作，其余步骤与核验仍待确认" in section and "请用户刷新确认，然后关闭 issue | 上一项完成 | 待确认 |" in section
assert "✅" not in section and c["html_url"] in section
c["body"] = "已执行：" + mf._field(item, "做什么")
assert mf.confirmations(d)["0"][0]["full"] is True
assert "维护者[确认执行](%s)，结果待核实 |" % c["html_url"] in mf._section(dict(rec, confirmations=mf.confirmations(d)))
# GitHub#897: an action with a shell pipe is confirmed by its full text too (the old split cut it at the pipe)
piped = "谁做：维护者 ｜ 做什么：跑 `a.sh | jq .x`，看结果 ｜ 怎么触发：合并后"
c["body"] = "已执行：跑 `a.sh | jq .x`，看结果"
got = mf.confirmations(dict(d, record=dict(rec, items=[piped, accept])))
assert list(got) == ["0"] and got["0"][0]["full"] is True, got
c["body"] = "\n\n已执行：`supabase/migrations/pr1985.sql`\r\n"   # blank lines around a real reply are fine
assert list(mf.confirmations(d)) == ["0"]
for body in ("已执行", "> 已执行：" + mf._field(item, "做什么"),
             "    已执行：`supabase/migrations/pr1985.sql`", "\t已执行：`supabase/migrations/pr1985.sql`",
             "\n    已执行：`supabase/migrations/pr1985.sql`",
             "```\n已执行：`supabase/migrations/pr1985.sql`\n```", "已执行：其他任务", "已执行：\n`supabase/migrations/pr1985.sql`"):
    c["body"] = body
    assert mf.confirmations(d) == {}, body
c["body"] = "已执行：`supabase/migrations/pr1985.sql`"
for key, value in (("writers", {"owner": False}), ("writers", {}), ("bots", ["owner"])):
    changed = dict(d, **{key: value})
    assert mf.confirmations(changed) == {}
for key, value in (("updated_at", "2026-12-05T05:39:11Z"), ("html_url", ""), ("user", None),
                   ("user", dict(login="owner", type="Bot"))):
    changed = dict(d, comments=[dict(c, **{key: value})])
    assert mf.confirmations(changed) == {}
ambiguous = dict(rec, items=[item, item])
assert mf.confirmations(dict(d, record=ambiguous)) == {}
conclusion = dict(target="1984", kind="issue", state="open", superseded=False,
                  newest="1985", labels=dict(human="pending/human", done="Done", agent="pending/agent"),
                  records=[dict(rec, confirmations=found)])
a = mf.conclude(conclusion)
assert a["followups"] and "请用户刷新确认，然后关闭 issue" in a["comment"] and "关闭" in a["comment"]
assert a["fp"] == mf.conclude(copy.deepcopy(conclusion))["fp"]
b = mf.conclude(dict(conclusion, records=[rec]))
assert a["fp"] != b["fp"]
print("confirmation scope, trust, timing, partial verification, closure and fingerprints passed")
PYTEST
then pass=$((pass + 1)); else fail=$((fail + 1)); fi

echo "㊵ 缩进代码块里的「已执行」只是示例：真实 poll 不带入确认、不提示无需重做；同轮普通回复照常带入"
for indent in "    " $'\t'; do
    fresh
    mkissue 395 "pending/PR" open
    mkmerged 396 feature/issue-395 "Refs #395"$'\n\n'"$ACKLIST" 2026-03-01T10:00:00Z ""
    jset comments.json '."396" = [{id:920, body:($i + "已执行：`migration.sql`"), user:{login:"maint",type:"User"},
        created_at:"2026-03-01T09:59:50Z", updated_at:"2026-03-01T09:59:50Z", html_url:"https://github.com/example/mf/pull/396#issuecomment-920"}]' --arg i "$indent"
    tick
    c=$(last_comment 395)
    chk "缩进 [$(printf '%q' "$indent")]：清单发了、不带确认、不提示无需重做" \
        "$(comments_of 395)/$(has "$c" 'issuecomment-920')/$(has "$c" '无需重做')/$(grep -c 'collaborators/maint' "$CALLS")" 1/no/no/0
done
fresh
mkissue 397 "pending/PR" open
mkmerged 398 feature/issue-397 "Refs #397"$'\n\n'"$ACKLIST" 2026-03-01T10:00:00Z ""
jset comments.json '."398" = [{id:930, body:"    已执行：`migration.sql`", user:{login:"maint",type:"User"},
    created_at:"2026-03-01T09:59:40Z", updated_at:"2026-03-01T09:59:40Z", html_url:"https://github.com/example/mf/pull/398#issuecomment-930"},
    {id:931, body:"\n已执行：`migration.sql`\n", user:{login:"maint",type:"User"},
    created_at:"2026-03-01T09:59:50Z", updated_at:"2026-03-01T09:59:50Z", html_url:"https://github.com/example/mf/pull/398#issuecomment-931"}]'
tick
c=$(last_comment 397)
chk "示例与真实回复同在：只带真实回复、提示无需重做" \
    "$(has "$c" 'issuecomment-931')/$(has "$c" 'issuecomment-930')/$(has "$c" '无需重做')" yes/no/yes

echo "㊶ 待办排成表格时一个字不丢（GitHub#897）：竖线、反斜杠、链接、提到标签名、标签前的文字、续行、没写分隔符；真实 poll"
fresh
mkissue 400 "pending/PR" open
body=$(cat <<'MD'
Refs #400

<!-- merge-followup:begin -->
- 谁做：维护者 ｜ 做什么：跑 `x.sh get | jq -c '.a | .b'`，再看 [说明](https://example.com/a) ｜ 怎么触发：部署后
- 谁做：维护者 ｜ 做什么：跑 `grep "a\|b" f`，核对正文里「怎么触发：」那一栏 ｜ 怎么触发：上一项之后
- （可选）谁做：运维 | 做什么：开开关 | 怎么触发：灰度后
  先看监控
- 谁做：提出者 做什么：验收 怎么触发：上线后
- **谁做：** 维护者 ｜ **做什么：** 关 issue ｜ **怎么触发：** 全部做完
- 谁做：维护者 ｜ 做什么：把导出文件的分隔符设为 | ｜ 怎么触发：看到表头里是 |
- 谁做：维护者|做什么：把标题的分隔符设为｜｜怎么触发：上一项之后
<!-- merge-followup:end -->
MD
)
mkmerged 401 feature/issue-400 "$body" 2026-03-01T10:00:00Z ""
mkmerged 402 feature/issue-400 "Refs #400"$'\n\n'"$LIST2" 2026-03-02T10:00:00Z ""
tick
c=$(last_comment 400)
want=$(cat <<'MD'
| 序号 | 谁做 | 做什么 | 怎么触发 |
| --- | --- | --- | --- |
| 1 | 维护者 | 人工验收登录页 | 部署后打开页面 |
| 序号 | 谁做 | 做什么 | 怎么触发 |
| --- | --- | --- | --- |
| 1 | 维护者 | 跑 `x.sh get \| jq -c '.a \| .b'`，再看 [说明](https://example.com/a) | 部署后 |
| 2 | 维护者 | 跑 `grep "a\\|b" f`，核对正文里「怎么触发：」那一栏 | 上一项之后 |
| 3 | 运维 | （可选） 开开关 | 灰度后 先看监控 |
| 4 | 提出者 | 验收 | 上线后 |
| 5 | 维护者 | 关 issue | 全部做完 |
| 6 | 维护者 | 把导出文件的分隔符设为 \| | 看到表头里是 \| |
| 7 | 维护者 | 把标题的分隔符设为｜ | 上一项之后 |
MD
)
chk "两个 PR 各一张表（新合并的在前），每格内容完整" "$(table_of "$c")" "$want"
chk "表格前有空行（否则 GitHub 不当表格）" "$(printf '%s\n' "$c" | grep -B1 '^| 序号' | grep -c '^$')" 2
chk "只发一条评论" "$(comments_of 400)" 1
fu=$(jq -c '[.merge_followup.prs["402", "401"] | {pr: "0", s, items, raw, body, merged_at}]' "$STATE")
chk "给机器人的结果评论用同一张表" \
    "$(table_of "$(jq -n --argjson fu "$fu" '{pr:"402", title:"t", base:"main", sha:"abc", conc:{followups:true, fu:$fu}, own_s:"list"}' \
        | python3 -B "$REPO_DIR/scripts/merge_followup.py" notice | jq -r .body)")" "$want"
tick
chk "下一轮不重发" "$(comments_of 400)" 1
echo "㊶-2 一格算不算填了：只有竖线和空白（普通空格、制表符、全角空格）= 没填，有别的字就原样保留"
got=""; want=""
for sp in " " $'\t' "　"; do
    for v in "$sp" "|$sp|" "｜$sp｜" "$sp|$sp"; do
        for it in "谁做：甲 ｜ 做什么：$v ｜ 怎么触发：乙" "谁做：甲 ｜ 做什么：乙 ｜ 怎么触发：$v"; do
            got+="$(mfp "<!-- merge-followup:begin -->\n- $it\n<!-- merge-followup:end -->\n") "; want+="bad "
        done
    done
done
chk "没填的一格 → 写法不对（3 种空白 × 4 种写法 × 中间一格 / 最后一格）" "$got" "$want"
got=$(python3 -B - "$REPO_DIR/scripts" 2>&1 <<'PY'
import itertools, sys
sys.path.insert(0, sys.argv[1])
import merge_followup as mf
ws, n = " \t\u3000", 0
for k in range(5):
    for v in map("".join, itertools.product(ws + "|｜x", repeat=k)):
        want = v.strip() if "x" in v else ""     # 有正文：只去两头空白；没有正文：算没填
        mid = mf._split("谁做：甲 ｜ 做什么：" + v + "｜怎么触发：乙")[1]
        last = mf._split("谁做：甲 ｜ 做什么：乙 ｜ 怎么触发：" + v)[1]
        assert mid == {"谁做": "甲", "做什么": want, "怎么触发": "乙"}, (v, mid)
        assert last == {"谁做": "甲", "做什么": "乙", "怎么触发": want}, (v, last)
        n += 1
print(n)
PY
)
chk "空白、竖线、正文的全部组合（最长 4 个字符）：有正文就逐字保留，没有就算没填" "$got" 1555
chk "标记之间写成表格 → 写法不对（登记仍只认列表）" \
    "$(mfp '<!-- merge-followup:begin -->\n| 谁做 | 做什么 | 怎么触发 |\n|---|---|---|\n| 维护者 | a | b |\n<!-- merge-followup:end -->\n')" bad

report_counts "$pass" "$fail"
echo "正式版：$pass 通过 / $fail 失败"
[ "$fail" -eq 0 ]
