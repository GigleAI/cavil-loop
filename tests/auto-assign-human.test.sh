#!/usr/bin/env bash
# kind: e2e
# parts: 2
# 条目挂上等人标签时，把这次要处理的人加进 assignee 的守卫 —— GitHub#839（scripts/auto-assign.sh 的等人段）。
#
# 跑法：bash tests/auto-assign-human.test.sh      （约 4 分钟，忙的开发机；分两段：TEST_PART=1/2、2/2）
# 依赖：jq、python3。不碰网络：和 tests/auto-assign.test.sh 共用假 gh（tests/fixtures/auto-assign-fake-gh.py），
# 它带状态、记下每次调用；这里另用到它的标签列表、事件记录、账号查询，以及「写入照做、回话丢了」。
#
# 每一轮都**真的**起 agent-poll.sh 子进程（派工脚本换成只记一行的桩），「发了几次指派、发给谁、用哪把令牌」
# 是数假 GitHub 收到的写入数出来的；跨轮的用例连续跑多轮真实脚本。
#
# 这块错了都不报错，只会悄悄变成别的样子：
#   · 只认提出者 → 贡献者提需求、维护者验收时指给贡献者
#   · 按「连续出现在列表里」认一次等人 → 摘了又挂的那次不再指派
#   · 没回话就重试 → 人自己删掉的被加回来；写入前不先记 → 进程被杀后重发
#   · 只看旧依据还在 → 刚加的点名、刚改的关联、刚合并的 PR 照样按旧判断写
#   · 读不到当成「没有」→ 事件晚到时沿用上一次等人的结果
#   · 两段都开时新建段只看「有没有负责人」→ 点名的条目多加一个提出者
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"
# shellcheck source=lib/parts.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/parts.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
FAKE="$TEST_DIR/fixtures/auto-assign-fake-gh.py"

unset CODING_AGENT_RELEASE_ROOT CLAUDE_PLUGIN_ROOT CAVIL_DEPLOY_ROOT CAVIL_DEPLOY_CONF \
      CODING_AGENT_CONFIG CODING_AGENT_RELEASE_LEASE_FD TICK_DIR GH_TOKEN WRITE_GH_TOKEN PROJECT_GH_TOKEN \
      AUTO_ASSIGN_REQUESTER AUTO_ASSIGN_PENDING_HUMAN REQUESTER_BOT_ACCOUNT DISPATCH_PROMPT_KIND LABEL_AUTOPILOT
export TZ=UTC

SANDBOX=$(mktemp -d)
cleanup() { [ -n "${KEEP_SANDBOX:-}" ] && { echo "SANDBOX=$SANDBOX"; return 0; }; chmod -R u+w "$SANDBOX" 2>/dev/null; rm -rf "$SANDBOX"; }
trap cleanup EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 -I "$FAKE"

POLL_TOKEN="ghp_POLL0000000000000000000000000000000"
WRITE_TOKEN="ghp_WRIT2222222222222222222222222222222"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}

SCRIPTS="$SANDBOX/real"
mkdir -p "$SCRIPTS"
cp -r "$REPO_DIR/scripts" "$REPO_DIR/prompts" "$SCRIPTS/"
for f in dispatch-new-issue dispatch-issue-comment dispatch-pr-comment; do
    cat > "$SCRIPTS/scripts/$f.sh" <<'STUB'
#!/usr/bin/env bash
echo "$(basename "$0" .sh) $1" >> "$FAKE_GH_DIR/dispatch.log"
STUB
done

iso_ago() { date -u -d "@$(( $(date +%s) - $1 ))" +%Y-%m-%dT%H:%M:%SZ; }
OLD="$(iso_ago 7200)"
CLK=0
# 每次改条目都换一个更新时间（列表靠它判断「有没有新情况」）；在当前 shell 里递增，不放进 $(…)
touch_item() { CLK=$((CLK + 1)); set_item "$1" ".updated_at = \"$(date -u -d "@$((1767225600 + 500000 + CLK))" +%Y-%m-%dT%H:%M:%SZ)\""; }

# new_env [KEY=VAL...]：默认只开等人段
new_env() {
    W="$SANDBOX/w"
    chmod -R u+w "$W" 2>/dev/null; rm -rf "$W"; mkdir -p "$W/state" "$W/gh" "$W/wt" "$W/project"
    cat > "$W/cavil-loop.config" <<CONF
REPO="acme/widget"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="aahtest$$"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
MAX_CONCURRENT_WORKERS=50
POST_MERGE_RETROSPECTIVE=false
AUTO_CLEANUP_ON_MERGE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
WORKER_SECRET_ENV=""
GH_TOKEN="$POLL_TOKEN"
WRITE_GH_TOKEN="$WRITE_TOKEN"
REQUESTER_BOT_ACCOUNT="req-bot"
AUTO_ASSIGN_REQUESTER=false
AUTO_ASSIGN_PENDING_HUMAN=true
PATH="$SANDBOX/bin:\$PATH"
CONF
    local kv; for kv in "$@"; do printf '%s\n' "$kv" >> "$W/cavil-loop.config"; done
    chmod 600 "$W/cavil-loop.config"
    jq -n --arg p "$POLL_TOKEN" --arg w "$WRITE_TOKEN" '{
        repo: "acme/widget",
        tokens: {($p): "poll", ($w): "write"},
        logins: {poll: "loop-bot", write: "loop-bot"},
        items: {}, unassignable: [], faults: [], hooks: [], events: {}, next_event: 1, users: {}
    }' > "$W/gh/world.json"
    : > "$W/gh/calls.log"; : > "$W/gh/dispatch.log"
}
world() { jq "$@" "$W/gh/world.json" > "$W/gh/world.tmp" && mv "$W/gh/world.tmp" "$W/gh/world.json"; }
item() {   # <n> <issue|pr> <作者> [jq 片段]
    local n="$1" k="$2" u="$3" extra="${4:-.}"
    world --arg n "$n" --arg k "$k" --arg u "$u" --arg c "$OLD" \
        ".items[\$n] = ({kind: \$k, state: \"open\", user: \$u, utype: \"User\", assignees: [], body: \"\", created_at: \$c, labels: []} | $extra)"
}
set_item() { world --arg n "$1" ".items[\$n] |= ($2)"; }
ev() {   # <n> <事件 JSON 片段（不含 id）>
    world --arg n "$1" ".next_event as \$id | .events[\$n] = ((.events[\$n] // []) + [({id: \$id} + ($2))]) | .next_event = (\$id + 1)"
}
labeled()   { ev "$1" "{event: \"labeled\", label: {name: \"$2\"}, actor: {login: \"$3\", type: \"${4:-User}\"}}"; }
unlabeled() { ev "$1" "{event: \"unlabeled\", label: {name: \"$2\"}, actor: {login: \"$3\", type: \"${4:-User}\"}}"; }
lab_on()  { set_item "$1" ".labels = ((.labels + [\"$2\"]) | unique)"; labeled "$1" "$2" "${3:-loop-bot}"; touch_item "$1"; }
lab_off() { set_item "$1" ".labels -= [\"$2\"]"; unlabeled "$1" "$2" "${3:-loop-bot}"; touch_item "$1"; }
# hand <n> <人> [标签]：这个人给条目打派工标签交给 agent，daemon 派工时摘掉
hand() { labeled "$1" "${3:-pending/agent}" "$2"; unlabeled "$1" "${3:-pending/agent}" loop-bot; }
user() { world --arg u "$1" --arg t "${2:-User}" '.users[$u] = $t'; }
unassign() { set_item "$1" ".assignees -= [\"$2\"]"; ev "$1" "{event: \"unassigned\", assignee: {login: \"$2\"}, actor: {login: \"${3:-$2}\", type: \"User\"}}"; touch_item "$1"; }
assignees() { jq -r --arg n "$1" '.items[$n].assignees | join(",")' "$W/gh/world.json"; }
tick() {
    : > "$W/gh/calls.log"; : > "$W/gh/dispatch.log"
    env FAKE_GH_DIR="$W/gh" CODING_AGENT_CONFIG="$W/cavil-loop.config" bash "$SCRIPTS/scripts/agent-poll.sh" >/dev/null 2>&1
}
n_calls() { grep -cE -- "$1" "$W/gh/calls.log" 2>/dev/null || true; }
writes() { n_calls '^WRITE assign'; }
writes_of() { n_calls "^WRITE assign #$1 "; }
hs() { jq -c "$1" "$W/state/auto-assign-human.json" 2>/dev/null || echo 无; }
rec() { hs ".items[\"$1\"].labels[\"${2:-pending/human}\"].state"; }
log_has() { grep -cF -- "$1" "$W/state/poll.log" 2>/dev/null || true; }
# 这一轮真的重新读过这一条的详情和事件（「0 个请求」不是因为根本没看它）
reread() { [ "$(n_calls "^GET repos/acme/widget/issues/$1 ")" -ge 1 ] && [ "$(n_calls "^GET repos/acme/widget/issues/$1/events")" -ge 1 ] && echo 读了 || echo 没读; }
dispatched() { grep -c . "$W/gh/dispatch.log" 2>/dev/null || true; }
# 派工用的条目 #1 + 一条已等人的 issue（普通标签），作者 alice，由 luosky 交给 agent
base_waiting() { item 1 issue alice '.labels = ["pending/agent"]'; }
waiting_issue() {   # <n> <作者> [交给 agent 的人]
    item "$1" issue "$2"; [ -z "${3:-}" ] || hand "$1" "$3"; lab_on "$1" pending/human
}

if part_on 1; then   # ═══ 段 1：1–5 ═══
echo "── 1. 开关：关着一个请求都不发；只开等人段时新建段不读 ──"
new_env AUTO_ASSIGN_PENDING_HUMAN=false
base_waiting; waiting_issue 2 alice luosky
tick
chk "派工照常" "$(dispatched)" 1
chk "两段都关：没读仓库标签、没写" "$(n_calls 'repos/acme/widget/labels')/$(writes)" "0/0"
for v in 1 yes TRUE on ""; do
    new_env "AUTO_ASSIGN_PENDING_HUMAN=$v"
    base_waiting; waiting_issue 2 alice luosky
    tick
    chk "写成「$v」也是关" "$(n_calls 'repos/acme/widget/labels')/$(writes)" "0/0"
done
new_env
base_waiting; waiting_issue 2 alice luosky
tick
chk "只开等人段：新建段没读按新建时间排的列表、没建它的进度文件" "$(n_calls 'sort=created')/$(test -e "$W/state/auto-assign.json" && echo 有 || echo 无)" "0/无"
chk "等人段读了标签列表并写了指派" "$(n_calls '^GET repos/acme/widget/labels')/$(writes)" "1/1"
chk "派工照常" "$(dispatched)" 1

echo "── 2. 要处理的人怎么认 ──"
new_env; base_waiting
user sam; user Kim
waiting_issue 2 alice luosky                                         # 贡献者提、维护者交给 agent → 维护者
waiting_issue 3 bob                                                   # 没人交给过 agent → 提出者
item 5 issue carol; hand 5 dave                                       # PR 自己没有交接事件 → 对应 issue 上的
item 4 pr loop-bot '.head_ref = "feature/issue-5"'; lab_on 4 pending/human
item 6 issue erin; hand 6 loop-bot; hand 6 req-bot; hand 6 "ci[bot]"; lab_on 6 pending/human   # 交接的不是真人 → 跳过 → 提出者
world '.events["6"][4].actor.type = "Bot"'
item 7 issue frank; lab_on 7 pending/human/sam                        # 点名 → 被点名的人
item 8 issue gina; lab_on 8 pending/human/nobody                      # 点名的不是账号 → 不加
item 9 issue henry; hand 9 luosky; lab_on 9 pending/human; lab_on 9 pending/human/kim   # 一开始两个都挂 → 只加点名的
item 10 issue ivan '.assignees = ["frank"]'; hand 10 jack; lab_on 10 pending/human     # 已有别人 → 加上，不摘
item 11 issue kate '.assignees = ["luosky"]'; hand 11 luosky; lab_on 11 pending/human  # 人已在 → 不写
item 12 issue liam '.state = "closed"'; hand 12 mona; lab_on 12 pending/human          # 已关闭但还在等人 → 照样
item 13 pr nora '.state = "closed" | .merged = true | .head_ref = "patch-1"'; lab_on 13 pending/human   # 合并后待办
item 14 issue oscar; hand 14 pat autopilot; lab_on 14 pending/human   # 交给 agent 的是托管标签
item 15 issue quinn; hand 15 rita pending/agent/01; lab_on 15 pending/human   # 派工标签的后缀变体
item 16 issue sara; hand 16 tom; hand 16 uma; lab_on 16 pending/human # 多次交接 → 最近的那次
tick
chk "派工照常" "$(dispatched)" 1
chk "交给 agent 的维护者（不是提出者）" "$(assignees 2)" luosky
chk "没人交给过 agent → 提出者" "$(assignees 3)" bob
chk "PR 上没有 → 对应 issue 上交给 agent 的人" "$(assignees 4)" dave
chk "交接的是 loop 账号 / 外部需求机器人 / 机器人 → 跳过，退回提出者" "$(assignees 6)" erin
chk "点名标签 → 被点名的人" "$(assignees 7)" sam
chk "点名的不是账号 → 不加，记下" "$(assignees 8)/$(rec 8 pending/human/nobody)" '/"not_account"'
chk "一开始两个都挂 → 只加点名的（账号名按 GitHub 的写法）" "$(assignees 9)/$(rec 9)" 'Kim/"deferred"'
chk "已有别人 → 加上，别人还在" "$(assignees 10)" frank,jack
chk "人已在 → 不写，记下" "$(writes_of 11)/$(rec 11)" '0/"present"'
chk "已关闭、还挂着等人标签的 issue → 照样" "$(assignees 12)" mona
chk "已合并、还挂着等人标签的 PR → 作者" "$(assignees 13)" nora
chk "托管标签算交给 agent" "$(assignees 14)" pat
chk "派工标签的后缀变体算交给 agent" "$(assignees 15)" rita
chk "多次交接取最近一次" "$(assignees 16)" uma
chk "一共 12 次写，全用写入身份" "$(writes)/$(n_calls '^WRITE .*token=write$')" "12/12"
tick
chk "下一轮：没有新情况（指派刷新了更新时间，重读一次），不再写" "$(writes)" 0
tick
chk "再下一轮：更新时间没变的条目一个都没读" "$(n_calls '^GET repos/acme/widget/issues/([2-9]|1[0-9])(/events)?[ ?]')" 0

echo "── 3. 点名优先：撤下点名恢复普通规则；普通已发过的不受点名增删影响 ──"
new_env; base_waiting; user sam
item 2 issue alice; hand 2 luosky; lab_on 2 pending/human; lab_on 2 pending/human/sam
tick
chk "两个都挂：只发给 sam" "$(writes)/$(assignees 2)" "1/sam"
lab_off 2 pending/human/sam
tick
chk "撤下点名、普通标签还在 → 按普通规则发 1 个" "$(writes)/$(assignees 2)" "1/sam,luosky"
tick
chk "之后不再写" "$(writes)" 0
new_env; base_waiting; user sam
waiting_issue 2 alice luosky
tick
chk "普通标签先加了 luosky" "$(assignees 2)" luosky
lab_on 2 pending/human/sam
tick
chk "补打点名 → 再发给 sam，luosky 还在；普通那次等人 0 个新请求" "$(writes)/$(writes_of 2)/$(assignees 2)/$(n_calls 'WRITE assign #2 luosky')" "1/1/luosky,sam/0"
lab_off 2 pending/human/sam
tick
chk "再撤下点名：普通那次等人仍是已指派，0 个请求" "$(writes)/$(rec 2)" '0/"assigned"'

echo "── 4. 每次等人最多一个请求 ──"
new_env; base_waiting
waiting_issue 2 alice luosky
tick
unassign 2 luosky
tick
chk "人删掉以后：重读了，0 个请求" "$(reread 2)/$(writes)/$(assignees 2)" "读了/0/"
tick
chk "再下一轮仍 0 个请求" "$(writes)" 0
lab_off 2 pending/human; lab_on 2 pending/human
tick
chk "两次检查之间摘了又挂 = 新的一次等人 → 再发 1 个" "$(writes)/$(assignees 2)" "1/luosky"
new_env; base_waiting
item 3 issue carol; hand 3 dave
item 2 pr loop-bot '.head_ref = "feature/issue-3"'; lab_on 2 pending/human
tick
chk "PR 先指派了对应 issue 上交给 agent 的 dave" "$(assignees 2)" dave
unassign 2 dave
hand 3 zoe autopilot; touch_item 3; touch_item 2
tick
chk "对应 issue 上又有人交接、PR 被刷新：重读了，不换人、不加第二个人" "$(reread 2)/$(writes)/$(assignees 2)" "读了/0/"

echo "── 5. 两段同时开 ──"
new_env AUTO_ASSIGN_REQUESTER=true; base_waiting; user sam
tick   # 新建段第一次只记进度
item 20 pr frank '.head_ref = "patch-20"'; lab_on 20 pending/human/sam
tick
chk "新 PR 从零负责人开始、首次检查前已点名：全部请求只有 1 个，给 sam" "$(writes)/$(n_calls 'WRITE assign #20 sam')" "1/1"
chk "最终名单只有 sam；新建段记「交给等人规则」" "$(assignees 20)/$(jq -c '.done["20"] // "推过去了"' "$W/state/auto-assign.json")" 'sam/"推过去了"'
chk "新建段的进度已越过它" "$(jq -c .cursor "$W/state/auto-assign.json")" 20
new_env AUTO_ASSIGN_REQUESTER=true; base_waiting; user sam
tick
item 21 issue frank
# 新建段第二次读 #21（写前复判）之前才打上点名
world '.hooks = [{path: "repos/acme/widget/issues/21", nth: 2, jq: ".items[\"21\"].labels = [\"pending/human/sam\"] | .events[\"21\"] = [{id: 900, event: \"labeled\", label: {name: \"pending/human/sam\"}, actor: {login: \"luosky\", type: \"User\"}}] | .items[\"21\"].updated_at = \"2026-06-01T00:00:00Z\""}]'
tick
chk "首次读没有、复判时已点名：新建段 0 个请求，不结算、进度停在它前面" "$(n_calls 'WRITE assign #21 frank')/$(jq -c '.done["21"] // null' "$W/state/auto-assign.json")/$(jq -c .cursor "$W/state/auto-assign.json")" "0/null/1"
chk "同一轮等人段只给 sam 发了 1 个" "$(writes_of 21)/$(assignees 21)" "1/sam"
tick
chk "下一轮新建段记「交给等人规则」，不加提出者；最终名单只有 sam" "$(jq -c '.done["21"] // "推过去了"' "$W/state/auto-assign.json")/$(writes)/$(assignees 21)" '"推过去了"/0/sam'
new_env AUTO_ASSIGN_REQUESTER=true AUTO_ASSIGN_PENDING_HUMAN=false; base_waiting; user sam
tick
item 22 issue frank; lab_on 22 pending/human/sam
tick
chk "只开新建段：照旧加提出者（不看等人标签）" "$(assignees 22)" frank
new_env AUTO_ASSIGN_REQUESTER=true; base_waiting
tick
item 23 issue frank
tick
hand 23 luosky; lab_on 23 pending/human
tick
chk "两段都开、建好时没挂等人标签：新建段加提出者，之后挂等人标签再按等人规则加" "$(assignees 23)" frank,luosky

fi

if part_on 2; then   # ═══ 段 2：6–10 ═══
echo "── 6. 写入结果：发过就不再发 ──"
new_env; base_waiting
waiting_issue 2 alice luosky
world '.faults = [{path: "repos/acme/widget/issues/2/assignees", method: "POST", times: 1}]'
tick
chk "请求失败：记「结果不明」、日志说可能漏指派" "$(rec 2)/$(log_has '可能漏指派')" '"sent_unknown"/1'
touch_item 2; tick
chk "下一轮重读了、0 个请求（不重试）" "$(reread 2)/$(writes)/$(assignees 2)" "读了/0/"
touch_item 2; tick
chk "再下一轮仍 0 个请求" "$(writes)" 0
new_env; base_waiting
waiting_issue 2 alice luosky
world '.faults = [{path: "repos/acme/widget/issues/2/assignees", method: "POST", times: 1, apply: true}]'
tick
chk "GitHub 其实加上了、回话丢了：记「结果不明」" "$(assignees 2)/$(rec 2)" 'luosky/"sent_unknown"'
tick
chk "下一轮看到人在名单：记「人已在名单」，上次请求结果仍是未知，0 个请求" "$(writes)/$(hs '.items["2"].labels["pending/human"] | [.state, .req]')" '0/["present","unknown"]'
new_env; base_waiting
waiting_issue 2 alice luosky
world '.faults = [{path: "repos/acme/widget/issues/2/assignees", method: "POST", times: 1}]'
tick
set_item 2 '.assignees = ["luosky"]'; touch_item 2
tick
chk "没回话之后维护者手动加了：记「人已在名单」、结果仍未知、0 个请求" "$(writes)/$(hs '.items["2"].labels["pending/human"] | [.state, .req]')" '0/["present","unknown"]'
new_env; base_waiting
waiting_issue 2 alice luosky
world '.no_assign_events = true | .faults = [{path: "repos/acme/widget/issues/2/assignees", method: "POST", times: 1, apply: true}]'
tick
set_item 2 '.assignees = []'; touch_item 2   # 人删掉了，事件记录还没出现
tick
chk "GitHub 已加 → 回话丢失 → 人删掉 → 事件晚到：重读了、0 个请求" "$(reread 2)/$(writes)/$(assignees 2)/$(rec 2)" '读了/0//"sent_unknown"'
new_env; base_waiting
item 2 issue outsider; lab_on 2 pending/human
world '.unassignable = ["outsider"]'
tick
chk "GitHub 不接受：记下、日志一次" "$(rec 2)/$(log_has '要处理的人 @outsider 不能被指派')" '"unaccepted"/1'
ev 2 '{event: "commented", actor: {login: "luosky", type: "User"}}'; touch_item 2
tick
chk "之后条目只多了一条评论：重读了、0 个请求" "$(reread 2)/$(writes)" "读了/0"
new_env; base_waiting
waiting_issue 2 alice luosky
mkdir "$W/state/auto-assign-human.json"
tick
chk "记录文件写不进去：0 个请求、日志说明" "$(writes)/$(log_has '本轮不发指派')" "0/1"
rm -rf "$W/state/auto-assign-human.json"
tick
chk "修好后下一轮发 1 个" "$(writes)/$(assignees 2)" "1/luosky"
new_env; base_waiting
waiting_issue 2 alice luosky
E=$(jq -r '.events["2"] | map(select(.event == "labeled" and .label.name == "pending/human")) | last.id' "$W/gh/world.json")
jq -n --argjson e "$E" '{items: {"2": {updated_at: "", labels: {"pending/human": {event: $e, who: "luosky", state: "sent", at: "x"}}}}, pending: {}}' > "$W/state/auto-assign-human.json"
tick
chk "停在「已记、未发」（发请求前后被杀）：重读了、0 个请求、日志一行、改记结果不明" "$(reread 2)/$(writes)/$(log_has '没记下结果')/$(rec 2)" '读了/0/1/"sent_unknown"'

echo "── 7. 读不到 ≠ 没有 ──"
new_env; base_waiting
waiting_issue 2 alice luosky
world '.faults = [{path: "repos/acme/widget/issues/2/events", times: 1}]'
tick
chk "事件读失败：0 个请求、不记" "$(writes)/$(rec 2)" "0/null"
tick
chk "恢复后发 1 个" "$(writes)/$(assignees 2)" "1/luosky"
new_env; base_waiting
waiting_issue 2 alice luosky
world '.faults = [{path: "repos/acme/widget/labels", times: 1}]'
tick
chk "仓库标签列表读失败：整段不动" "$(writes)/$(hs .)" "0/无"
new_env; base_waiting
waiting_issue 2 alice luosky
waiting_issue 3 bob
tick
chk "先指派了 #2 #3" "$(assignees 2)/$(assignees 3)" "luosky/bob"
world '.faults = [{path: "repos/acme/widget/issues", times: 1, q: "state=all&labels="}]'
lab_off 3 pending/human
tick
chk "条目列表读失败：#3 的记录不删" "$(hs '.items | has("3")')" true
tick
chk "列表读全以后：已不再等人的 #3 记录删掉" "$(hs '.items | has("3")')" false
new_env; base_waiting
item 2 issue alice '.labels = ["pending/human"]'; hand 2 luosky   # 列表看到了标签，事件还没有
tick
chk "挂着标签但事件里找不到挂标签事件：0 个请求、不记" "$(writes)/$(rec 2)/$(hs '.pending["2"]')" "0/null/1"
labeled 2 pending/human loop-bot; touch_item 2
tick
chk "事件补上后发 1 个" "$(writes)/$(assignees 2)" "1/luosky"
new_env; base_waiting
item 2 issue alice; hand 2 luosky
labeled 2 pending/human loop-bot; unlabeled 2 pending/human loop-bot
set_item 2 '.labels = ["pending/human"]'; touch_item 2    # 又挂上了，新的「加上」事件还没出现
tick
chk "只有旧的加上和摘掉、缺新的加上：0 个请求、不记" "$(writes)/$(rec 2)" "0/null"
labeled 2 pending/human loop-bot; touch_item 2
tick
chk "新的加上出现后发 1 个" "$(writes)/$(assignees 2)" "1/luosky"
new_env; base_waiting; user sam
item 2 issue alice; lab_on 2 pending/human/sam
world '.faults = [{path: "users/sam", times: 1}]'
tick
chk "点名账号读失败：0 个请求、不记" "$(writes)/$(rec 2 pending/human/sam)" "0/null"
tick
chk "恢复后发给 sam" "$(assignees 2)" sam

echo "── 8. 发请求前整条复判：任何一项变了就不写不记 ──"
recheck() {   # <说明> <要改的路径> <jq（改世界）> [造条目的命令...]
    local what="$1" path="$2" jqf="$3"; shift 3
    new_env; base_waiting; user sam
    "$@"
    world --arg p "$path" --arg j "$jqf" '.hooks = [{path: $p, nth: 2, jq: $j}]'
    tick
    chk "${what}：0 个请求、不记" "$(writes)/$(rec 2)" "0/null"
}
mk_issue() { waiting_issue 2 alice luosky; }
mk_agent_pr() { item 3 issue carol; hand 3 dave; item 2 pr loop-bot '.head_ref = "feature/issue-3"'; hand 2 luosky; lab_on 2 pending/human; }
mk_human_pr() { item 2 pr frank '.head_ref = "patch-1"'; hand 2 luosky; lab_on 2 pending/human; }
recheck "新增点名标签" repos/acme/widget/issues/2 '.items["2"].labels += ["pending/human/sam"]' mk_issue
recheck "assignee 名单变了" repos/acme/widget/issues/2 '.items["2"].assignees = ["zed"]' mk_issue
recheck "等人标签被摘" repos/acme/widget/issues/2 '.items["2"].labels -= ["pending/human"]' mk_issue
recheck "交给 agent 的人变了" repos/acme/widget/issues/2/events '.events["2"] += [{id: 950, event: "labeled", label: {name: "pending/agent"}, actor: {login: "yan", type: "User"}}]' mk_issue
recheck "agent 开的 PR 被合并" repos/acme/widget/pulls/2 '.items["2"].merged = true | .items["2"].state = "closed"' mk_agent_pr
recheck "agent 开的 PR 推了新提交" repos/acme/widget/pulls/2 '.items["2"].head_sha = "1111111111111111111111111111111111111111"' mk_agent_pr
recheck "人开的 PR 换了来源分支" repos/acme/widget/pulls/2 '.items["2"].head_ref = "patch-2"' mk_human_pr
recheck "人开的 PR 被合并" repos/acme/widget/pulls/2 '.items["2"].merged = true | .items["2"].state = "closed"' mk_human_pr
recheck "条目字段缺失" repos/acme/widget/issues/2 '.items["2"].drop_issue = ["assignees"]' mk_issue
new_env; base_waiting
waiting_issue 2 alice luosky
world '.hooks = [{path: "repos/acme/widget/issues/2", nth: 2, jq: ".items[\"2\"].assignees = [\"zed\"]"}]'
tick
tick
chk "下一轮按新情况重判后发 1 个" "$(n_calls 'WRITE assign #2 luosky')/$(assignees 2)" "1/zed,luosky"

echo "── 9. 记录文件 ──"
new_env; base_waiting
waiting_issue 2 alice luosky
echo garbage > "$W/state/auto-assign-human.json"
tick
chk "读不懂：0 个请求、不覆盖、日志说明" "$(writes)/$(cat "$W/state/auto-assign-human.json")/$(log_has '读不懂')" "0/garbage/1"
new_env; base_waiting
waiting_issue 2 alice luosky
world '.faults = [{path: "repos/acme/widget/issues/2/assignees", method: "POST", times: 1, apply: true}]'
tick; rm -f "$W/state/auto-assign-human.json"
tick
chk "已发、回话丢失后记录被删：人在名单里 → 重读了、0 个" "$(reread 2)/$(writes)" "读了/0"
new_env; base_waiting
waiting_issue 2 alice luosky
tick; unassign 2 luosky; rm -f "$W/state/auto-assign-human.json"
tick
chk "记录被删、名单里没有但事件里有之后的取消指派 → 重读了、0 个" "$(reread 2)/$(writes)" "读了/0"
new_env; base_waiting
waiting_issue 2 alice luosky
world '.no_assign_events = true | .faults = [{path: "repos/acme/widget/issues/2/assignees", method: "POST", times: 1, apply: true}]'
tick; set_item 2 '.assignees = []'; touch_item 2; rm -f "$W/state/auto-assign-human.json"
tick
chk "记录被删、两样都看不到 → 会再发 1 个（文档写明的界限）" "$(writes)" 1
new_env AUTO_ASSIGN_PENDING_HUMAN=false; base_waiting
waiting_issue 2 alice luosky
tick
chk "关掉开关：0 个请求" "$(writes)" 0

echo "── 10. 跟轮询节奏：跳过的一轮不指派，下一次完整检查才发 ──"
new_env 'POLL_BACKOFF_LADDER="86400:300"' POLL_IDLE_PROBE=false; base_waiting
waiting_issue 2 alice luosky
now=$(date +%s)
jq -n --argjson n "$now" '{next_due: ($n + 1000), last_poll: ($n - 10), last_active: ($n - 10), fail_streak: 0, fingerprint: ""}' > "$W/state/poll-pace.json"
tick
chk "这一轮被节奏跳过：0 个指派请求、没读标签" "$(writes)/$(n_calls 'repos/acme/widget/labels')" "0/0"
rm -f "$W/state/poll-pace.json"
tick
chk "下一次完整检查：发 1 个" "$(writes)/$(assignees 2)" "1/luosky"
echo "── 11. 代码复审第 1 轮：人开的 PR 顺着关联找、每轮一个请求、判不了整条停、空账号、同一秒摘了又挂 ──"
new_env; base_waiting
item 3 issue carol; hand 3 luosky
item 2 pr alice '.head_ref = "patch-1" | .body = "修一下\n\nCloses #3"'; lab_on 2 pending/human
item 5 issue dave; hand 5 mona
item 4 pr erin '.head_ref = "feature/issue-5" | .head_repo = "erin/widget" | .body = "Fixes #5"'; lab_on 4 pending/human
tick
chk "人开的 PR：顺着正文关联到 issue，加上在 issue 上交给 agent 的人（不是 PR 作者）" "$(assignees 2)/$(n_calls '^GET repos/acme/widget/issues/3/events')" "luosky/2"
chk "fork 来的人开 PR：不看 fork 的分支名，按正文关联" "$(assignees 4)" mona
new_env; base_waiting; user kim; user sam
item 2 pr frank '.head_ref = "patch-2"'; lab_on 2 pending/human/kim; lab_on 2 pending/human/sam
tick
chk "两个点名：这一轮只发 1 个（先 kim）" "$(writes)/$(assignees 2)" "1/kim"
lab_off 2 pending/human/sam
tick
chk "sam 的点名在两轮之间撤下：下一轮重读后 0 个请求，最终只有 kim" "$(reread 2)/$(writes)/$(assignees 2)" "读了/0/kim"
new_env; base_waiting; user kim; user sam
item 2 pr frank '.head_ref = "patch-2"'; lab_on 2 pending/human/kim; lab_on 2 pending/human/sam
tick; tick
chk "两个点名都保留（正对照）：下一轮再发给 sam，最终两个人" "$(n_calls 'WRITE assign #2 sam')/$(assignees 2)" "1/kim,sam"
new_env; base_waiting; user kim; user sam
item 2 issue frank
labeled 2 pending/human/kim luosky; unlabeled 2 pending/human/kim luosky
labeled 2 pending/human/sam luosky
set_item 2 '.labels = ["pending/human/kim", "pending/human/sam"]'; touch_item 2
tick
chk "kim 的事件最后一笔是摘掉、sam 的正常：整条不动，sam 也不发" "$(writes)/$(rec 2 pending/human/sam)/$(hs '.pending["2"]')" "0/null/1"
labeled 2 pending/human/kim luosky; touch_item 2
tick
chk "kim 的挂标签事件补上后：这一轮发 1 个" "$(writes)/$(assignees 2)" "1/kim"
new_env; base_waiting
item 2 issue alice; ev 2 '{event: "labeled", label: {name: "pending/agent"}, actor: {login: "", type: "User"}}'; lab_on 2 pending/human
tick
chk "交接事件的操作人账号名为空：判不了，0 个请求、不记" "$(writes)/$(rec 2)/$(hs '.pending["2"]')" "0/null/1"
world '.events["2"][0].actor.login = "luosky"'; touch_item 2
tick
chk "账号名正常后：加上交接的维护者" "$(assignees 2)" luosky
new_env; base_waiting
item 2 issue alice; hand 2 luosky; ev 2 '{event: "labeled", label: {name: "pending/agent"}, actor: null}'; lab_on 2 pending/human
tick
chk "最近一次交接的操作人是 null（账号已删）：不算交接人，往前找到 luosky" "$(assignees 2)" luosky
new_env; base_waiting
waiting_issue 2 alice luosky
tick; tick
U=$(jq -r '.items["2"].updated_at' "$W/gh/world.json")
unassign 2 luosky; lab_off 2 pending/human; lab_on 2 pending/human
set_item 2 ".updated_at = \"$U\""    # 同一秒里摘了又挂：列表上的更新时间和上次一样
tick
chk "更新时间没变、上次核对不满 10 分钟：这一轮不读它（文档写明的时延）" "$(reread 2)/$(writes)" "没读/0"
# 直接写一个 700 秒前的核对时间（不用减法：旧版记录里没有这个字段，对拍时也得是合法的输入）
jq --argjson t "$(( $(date +%s) - 700 ))" '.items["2"].checked_at = $t' "$W/state/auto-assign-human.json" > "$W/s.tmp" && mv "$W/s.tmp" "$W/state/auto-assign-human.json"
tick
chk "满 10 分钟后重读：认出新的一次等人，发 1 个" "$(reread 2)/$(writes)/$(assignees 2)" "读了/1/luosky"

echo "── 12. 代码复审第 2 轮：交接事件操作人的四种形状、两段共用同一个 PR 关联判断 ──"
actor_case() {   # <说明> <操作人 JSON> <期望>
    new_env; base_waiting
    item 2 issue alice; ev 2 "{event: \"labeled\", label: {name: \"pending/agent\"}, actor: $2}"; lab_on 2 pending/human
    tick
    chk "$1" "$(writes)/$(assignees 2)/$(rec 2)" "$3"
}
new_env; base_waiting
item 2 issue alice; ev 2 '{event: "labeled", label: {name: "pending/agent"}}'; lab_on 2 pending/human
tick
chk "操作人字段整个缺失：判不了，0 个请求、不记（不退回提出者）" "$(writes)/$(assignees 2)/$(rec 2)" "0//null"
actor_case "账号类型不认识：判不了，0 个请求、不记" '{login: "luosky", type: "Alien"}' '0//null'
actor_case "操作人为 null（账号已删）：不算交接人，退回提出者" 'null' '1/alice/"assigned"'
actor_case "正常的维护者账号：加上交接的维护者" '{login: "luosky", type: "User"}' '1/luosky/"assigned"'
new_env AUTO_ASSIGN_REQUESTER=true; base_waiting
tick
item 3 issue carol; hand 3 luosky
item 4 issue dave; hand 4 mona
item 5 pr loop-bot '.head_ref = "feature/issue-3" | .body = "Closes #4"'
item 6 pr frank '.head_ref = "feature/issue-3" | .body = "Closes #4"'; lab_on 6 pending/human
tick
chk "同仓 PR 分支名指向 #3、正文指向 #4：新建段按分支名找到 #3 的提出者" "$(assignees 5)" carol
chk "同样的 PR 在等人段：也按分支名，加 #3 上交给 agent 的人" "$(assignees 6)" luosky

echo "── 13. 代码复审第 3 轮：三处账号输入用同一条规则，读不懂的不记成最终结果 ──"
named_case() {   # <说明> <账号类型 JSON> <期望>
    new_env; base_waiting
    world --argjson t "$2" '.users.sam = $t'
    item 2 issue frank; lab_on 2 pending/human/sam
    tick
    chk "$1" "$(writes)/$(assignees 2)/$(rec 2 pending/human/sam)" "$3"
}
named_case "点名账号类型不认识：判不了，0 个请求、不记" '"Alien"' '0//null'
world '.users.sam = "User"'
tick
chk "同一次等人、标签没摘挂：账号恢复成个人账号后发 1 个" "$(writes)/$(assignees 2)" "1/sam"
named_case "点名账号回答里没有类型：判不了，0 个请求、不记" 'null' '0//null'
named_case "点名的是机器人账号（认识但不是个人账号）：这次等人不加人，记下" '"Bot"' '0//"not_account"'
named_case "点名的是个人账号：加上" '"User"' '1/sam/"assigned"'
new_env; base_waiting
item 2 issue alice '.utype = "Alien"'; lab_on 2 pending/human
tick
chk "没人交接、提出者账号类型不认识：判不了，0 个请求、不记" "$(writes)/$(assignees 2)/$(rec 2)" "0//null"
set_item 2 '.utype = "User"'
tick
chk "提出者账号恢复后（同一次等人）发 1 个" "$(writes)/$(assignees 2)" "1/alice"

echo "── 14. 代码复审第 4 轮：往上找的每一层也过同一张字段表，上游变了也算依据变了 ──"
SUBMARK() { printf '%s' "body\\n\\n<!-- agent-split-from: #$1 -->"; }
PARENT_URL() { printf 'https://api.github.com/repos/acme/widget/issues/%s' "$1"; }
mk_sub() {   # 父 #2（carol，luosky 交给 agent），拆出的子 #3 等人
    item 2 issue carol "${1:-.}"; hand 2 luosky
    item 3 issue loop-bot ".parent = \"$(PARENT_URL 2)\" | .body = \"$(SUBMARK 2)\""; lab_on 3 pending/human
}
new_env; base_waiting; mk_sub '.utype = "Alien"'
tick
chk "父 issue 作者账号类型不认识：判不了，0 个请求、不记" "$(writes)/$(rec 3)/$(hs '.pending["3"]')" "0/null/1"
set_item 2 '.utype = "User"'
tick
chk "父 issue 恢复后（同一次等人）发 1 个，加父 issue 上交接的人" "$(writes)/$(assignees 3)" "1/luosky"
new_env; base_waiting
item 3 issue carol; hand 3 luosky
item 4 pr frank '.head_ref = "patch-4" | .body = "Closes #3"'; lab_on 4 pending/human
world '.hooks = [{path: "repos/acme/widget/issues/3", nth: 2, jq: ".items[\"3\"].user = \"carol2\""}]'
tick
chk "两次判定之间关联 issue 的作者改名（交接人没变）：0 个请求、不记" "$(writes)/$(rec 4)" "0/null"
tick
chk "下一轮按新情况发 1 个" "$(writes)/$(assignees 4)" "1/luosky"
new_env; base_waiting; mk_sub
world '.hooks = [{path: "repos/acme/widget/issues/2", nth: 2, jq: ".items[\"2\"].state = \"closed\""}]'
tick
chk "两次判定之间父 issue 被关闭（交接人没变）：0 个请求、不记" "$(writes)/$(rec 3)" "0/null"
tick
chk "下一轮按新情况发 1 个" "$(writes)/$(assignees 3)" "1/luosky"

fi

report_counts "$pass" "$fail"
echo
if [ "$fail" -eq 0 ]; then echo "✅ 全部通过（$pass 项）"; exit 0; fi
echo "❌ $fail 项失败（共 $((pass + fail)) 项）"; exit 1
