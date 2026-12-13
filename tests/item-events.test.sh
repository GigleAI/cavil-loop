#!/usr/bin/env bash
# kind: e2e
# 条目的事件记录：长条目上 GitHub 只给最早的 310 条，最新的加 / 摘标签读不到 —— GitHub#870。
#
# 跑法：bash tests/item-events.test.sh
# 依赖：bash、jq、python3、git。不碰网络：有状态的假 GitHub（tests/lib/fake_github.py；放了 events_cap 文件 =
# REST 事件只给最早的 N 条，并回答单类 GraphQL 时间线查询，事件的全局编号按真格式由编号编出）+ 假 tmux。
#
# 这块错了不报错，只会让判断悄悄看旧历史：
#   · 只读 REST → 长 PR 上维护者新打的托管标签永远看不到，每轮「标签记录和当前标签对不上」（本次故障）
#   · 某一类也被截断时当成读全了 → 拿旧记录下结论
#   · 补读的记录和已读的对不上（缺一条、编号解错、账号写法不同）却照用 → 编号乱序，先后判错
#   · 短条目也去补读 → 多花请求，且全靠一个 GitHub 不承诺的编号格式
# 一、公共读取本身（真实命令行入口 scripts/item_events.py）；二、真实「编号 ↔ 全局编号」和两边响应的对照（取自公开仓库
# GigleAI/cavil-loop，tests/fixtures/item-events/real-pairs.json）；三、_lib.sh 里的调用方在长条目上的结论；
# 四、本次故障走真实轮询入口 agent-poll.sh：长 PR 上维护者打的托管标签 → 接手；记录太长 → 交人且不叫人重打。
set -uo pipefail
# shellcheck source=lib/report.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/report.sh"

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$TEST_DIR")"
SCRIPTS="$REPO_DIR/scripts"

SANDBOX=$(mktemp -d)
trap '[ -n "${KEEP_SANDBOX:-}" ] && echo "SANDBOX=$SANDBOX" || rm -rf "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/bin" "$SANDBOX/home"
export HOME="$SANDBOX/home"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export TZ=UTC
unset CODING_AGENT_RELEASE_ROOT LABEL_AUTOPILOT DISPATCH_AUTOPILOT DISPATCH_AUTOPILOT_ISSUE DISPATCH_AUTOPILOT_PR \
      DISPATCH_AUTOPILOT_WHERE DISPATCH_PROMPT_KIND TRUSTED_REPOS
unset GH_TOKEN WRITE_GH_TOKEN GITHUB_TOKEN
export FAKE_GH_REPO="example/ap"
export PATH="$SANDBOX/bin:$PATH"

bash "$TEST_DIR/lib/fake_gh_client.sh" install "$SANDBOX/bin/gh" python3 "$TEST_DIR/lib/fake_github.py"
cat > "$SANDBOX/bin/tmux" <<'SH'
#!/usr/bin/env bash
case "$1" in has-session) exit 1 ;; ls|list-sessions) exit 1 ;; esac
exit 0
SH
chmod +x "$SANDBOX/bin/tmux"

pass=0; fail=0
chk() {
    if [ "$2" = "$3" ]; then echo "  ✅ $1"; pass=$((pass+1))
    else echo "  ❌ $1 (期望 [$3]，实得 [$2])"; fail=$((fail+1)); fi
}
has() { case "$2" in *"$3"*) chk "$1" yes yes ;; *) chk "$1" "没有「$3」：$2" yes ;; esac; }
section() { echo "$1"; }

W="$SANDBOX/run"
R="repos/example/ap"
fresh() {   # [额外配置行…]
    rm -rf "$W"; mkdir -p "$W/state" "$W/wt" "$W/gh"
    git init -q -b main "$W/project" 2>/dev/null
    GD="$W/gh"; export FAKE_GH_DIR="$GD"; CALLS="$GD/calls.log"; STATE="$W/state/state.json"
    CONF="$W/cavil-loop.config"
    cat > "$CONF" <<CONF
REPO="example/ap"
PROJECT_ROOT="$W/project"
WORKTREE_BASE="$W/wt"
STATE_DIR="$W/state"
TMUX_PREFIX="ietest"
BRANCH_PREFIX="feature/issue-"
SESSION_NAME_PREFIX="issue"
LABEL_PENDING_AGENT="pending/agent"
LABEL_PENDING_HUMAN="pending/human"
LABEL_PENDING_BLOCKED=""
LABEL_PENDING_LATER=""
ENABLE_ROUND_LOG=""
LABEL_AGENT_DOING="doing/agent"
LABEL_PENDING_REVIEW="pending/review"
LABEL_AUTOPILOT="autopilot"
POST_MERGE_RETROSPECTIVE=false
AUTO_CLEANUP_ON_MERGE=false
PENDING_HUMAN_CONFLICT_CHECK=false
POLL_BACKOFF_LADDER=""
PRICE_AUTO_FETCH=0
MAX_CONCURRENT_WORKERS=0
AUTOPILOT_UNKNOWN_MAX=3
PATH="$SANDBOX/bin:\$PATH"
GH_TOKEN="fake-token-for-test"
CONF
    local l; for l in "$@"; do printf '%s\n' "$l" >> "$CONF"; done
    echo '{}' > "$GD/items.json"; echo '{}' > "$GD/labels.json"; echo '{}' > "$GD/events.json"
    echo '{}' > "$GD/comments.json"; echo '{"maint":"admin"}' > "$GD/perms.json"
    echo '{}' > "$GD/checks.json"; echo '{}' > "$GD/files.json"; echo loop-bot > "$GD/me"
    echo 310 > "$GD/events_cap"
}
jset() { local f="$GD/$1" e="$2"; shift 2; jq "$@" "$e" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
# 往条目 n 的事件记录末尾追加；时间按条数递增（真 GitHub 上编号和时间同向）。EV_EXTRA = 额外字段（JSON）
ev() {   # <n> <事件> <标签或 -> <操作人> [账号类型]
    local x="${EV_EXTRA:-}"; [ -n "$x" ] || x='{}'
    jset events.json '((.[$n] // []) | length) as $k
        | .[$n] = ((.[$n] // []) + [({event:$e, actor:{login:$a, type:$t},
            created_at:("2026-01-01T00:00:00Z" | fromdateiso8601 + $k | todateiso8601)}
            + (if $l == "-" then {} else {label:{name:$l}} end) + $x)])' \
        --arg n "$1" --arg e "$2" --arg l "$3" --arg a "$4" --arg t "${5:-User}" --argjson x "$x"
}
pad() {   # <n> <条数>：无关的事件（被提到），把记录撑长
    jset events.json '((.[$n] // []) | length) as $b
        | .[$n] = ((.[$n] // []) + [range($k) as $i | {event:"mentioned", actor:{login:"maint", type:"User"},
            created_at:("2026-01-01T00:00:00Z" | fromdateiso8601 + $b + $i | todateiso8601)}])' \
        --arg n "$1" --argjson k "$2"
}
mkissue() { jset items.json '.[$n] = {kind:"issue", state:"open", title:"t", body:"需求", user:{login:"maint"}, updated_at:"2026-01-01T00:00:00Z"}' --arg n "$1"
            jset labels.json '.[$n] = ($l | split(",") | map(select(. != "")))' --arg n "$1" --arg l "$2"; }
cli() { python3 "$SCRIPTS/item_events.py" "$@"; }
n_calls() { grep -cE -- "$1" "$CALLS" 2>/dev/null || true; }
gql_calls() { n_calls '^gh api graphql .*timelineItems'; }
rest_all() { gh api --paginate --slurp "$R/issues/$1/events" | jq -c '[.[][]]'; }

# ═══ 一、公共读取 ═══
section "【1】短条目（不到 300 条）：就是 REST 的结果，一个 GraphQL 请求都不发"
fresh; mkissue 3 ""; ev 3 labeled autopilot maint; pad 3 20; ev 3 unlabeled autopilot maint
: > "$CALLS"; out=$(cli example/ap 3 labeled unlabeled); rc=$?; nrest=$(n_calls "^gh api --paginate --slurp $R/issues/3/events\$")
chk "读全（退出码 0）" "$rc" 0
chk "结果和 REST 给的逐字相同" "$out" "$(rest_all 3)"
chk "没发 GraphQL 请求" "$(gql_calls)" 0
chk "到达性 · 确实读了 REST 事件（和改动前同一条命令），只读一次" "$nrest" 1
chk "--slurp 包成一页：[[…]]" "$(cli --slurp example/ap 3 labeled | jq -c '[length, (.[0] | length)]')" "[1,22]"
fresh; mkissue 3 ""; pad 3 299
: > "$CALLS"; cli example/ap 3 labeled >/dev/null
chk "299 条 → 仍是短条目，不发 GraphQL" "$(gql_calls)" 0
pad 3 1; : > "$CALLS"; out=$(cli example/ap 3 labeled)
chk "300 条（到了门槛、其实没截断）→ 发了 GraphQL 核对" "$([ "$(gql_calls)" -gt 0 ] && echo yes || echo no)" yes
chk "  → 没有尾巴可补，结果和 REST 相同" "$out" "$(rest_all 3)"

section "【2】长条目：REST 只给最早 310 条，最新的托管标签在截断点之后 → 按类补上"
fresh; mkissue 4 "autopilot"
ev 4 labeled autopilot maint; pad 4 300; ev 4 unlabeled autopilot loop-bot          # 0、1..300、301
ev 4 labeled pending/agent app[bot] Bot                                                # 302：机器人账号（重叠部分）
pad 4 8                                                                                # 303..310 → REST 给到 309
ev 4 labeled pending/human app[bot] Bot                                                # 311：截断点之后，机器人账号
EV_EXTRA='{"assignee":{"login":"maint","type":"User"},"assigner":{"login":"loop-bot","type":"User"}}' ev 4 assigned - maint
ev 4 labeled autopilot maint                                                           # 313：维护者重新打上
: > "$CALLS"
chk "到达性 · REST 只给了 310 条" "$(rest_all 4 | jq length)" 310
out=$(cli example/ap 4 labeled unlabeled assigned); rc=$?
chk "读全（退出码 0）" "$rc" 0
chk "前 310 条原样保留" "$(printf '%s' "$out" | jq -c '.[:310]')" "$(rest_all 4)"
chk "补上截断点之后的三条（编号升序）" "$(printf '%s' "$out" | jq -c '[.[310:][] | [.id, .event]]')" '[[5311,"labeled"],[5312,"assigned"],[5313,"labeled"]]'
chk "最后一次托管标签是维护者打上的（以前只看到摘掉）" \
    "$(printf '%s' "$out" | jq -c '[.[] | select(.label.name == "autopilot")] | last | [.event, .actor.login, .actor.type]')" '["labeled","maint","User"]'
chk "机器人账号写回 REST 的写法（带 [bot]、类型 Bot）" "$(printf '%s' "$out" | jq -c '.[310] | .actor')" '{"login":"app[bot]","type":"Bot"}'
chk "指派事件照 REST：actor 是被指派的人，操作者在 assigner" \
    "$(printf '%s' "$out" | jq -c '.[311] | [.actor.login, .assignee.login, .assigner.login]')" '["maint","maint","loop-bot"]'
chk "到达性 · 按类发了 GraphQL（加 / 摘 / 指派各一次）" "$(gql_calls)" 3
chk "只要「加标签」时不补别的类型" "$(cli example/ap 4 labeled | jq -c '[.[310:][] | .event] | unique')" '["labeled"]'

section "【3】某一类本身也超过上限（像 GigleTutor-Web#774）→ 判不了，明说记录太长"
fresh; mkissue 5 ""
jset events.json '.["5"] = [range(320) as $i | {event:(if $i % 2 == 0 then "labeled" else "unlabeled" end), label:{name:"x"},
        actor:{login:"maint", type:"User"}, created_at:("2026-01-01T00:00:00Z" | fromdateiso8601 + $i | todateiso8601)}]
    + [range(320) as $i | {event:"labeled", label:{name:"y"}, actor:{login:"maint", type:"User"},
        created_at:("2026-02-01T00:00:00Z" | fromdateiso8601 + $i | todateiso8601)}]'
out=$(cli example/ap 5 labeled unlabeled); rc=$?
chk "退出码 2（判不了）" "$rc" 2
has "原因写「事件记录太长」" "$out" "事件记录太长"
has "  → 点明是哪一类" "$out" "「加标签」"

section "【3b】全是同一类的完整记录：没到 310 的上限就不算太长（299 / 300 / 309 条读全，310 条判不了）"
allsame() {   # <条数>：条目 9 的记录全是加标签，一条不缺
    fresh; mkissue 9 ""
    jset events.json '.["9"] = [range($k) as $i | {event:"labeled", label:{name:"x"}, actor:{login:"maint", type:"User"},
        created_at:("2026-01-01T00:00:00Z" | fromdateiso8601 + $i | todateiso8601)}]' --argjson k "$1"
}
for k in 299 300 309 310; do
    allsame "$k"; : > "$CALLS"; out=$(cli example/ap 9 labeled); rc=$?
    case "$k" in
        299) chk "299 条：短条目，读全、不发 GraphQL" "$rc/$(printf '%s' "$out" | jq length)/$(gql_calls)" "0/299/0" ;;
        310) chk "310 条（到了上限，可能被截）→ 判不了、说记录太长" "$rc/$(printf '%s' "$out" | grep -c 事件记录太长)" "2/1" ;;
        *)   chk "$k 条：发了 GraphQL 核对（翻到最后一页，共 $(( (k + 99) / 100 )) 页），读全、结果和 REST 相同" \
                 "$rc/$(gql_calls)/$([ "$out" = "$(rest_all 9)" ] && echo same || echo diff)" "0/$(( (k + 99) / 100 ))/same" ;;
    esac
done

section "【4】补读到的和已读到的对不上 → 判不了（每种各一例），读失败 → 1"
long5() {   # 一个干净的长条目 6：310 条之后还有两条加标签
    fresh; mkissue 6 ""; ev 6 labeled a maint; pad 6 305; ev 6 labeled b maint; pad 6 4; ev 6 labeled c maint; ev 6 unlabeled c maint
}
long5; chk "到达性 · 干净的长条目读得全" "$(cli example/ap 6 labeled unlabeled >/dev/null; echo $?)" 0
long5; echo 5000 > "$GD/gql_drop_6"
out=$(cli example/ap 6 labeled); chk "REST 已有的一条在 GraphQL 结果里缺了 → 2" "$?/$(printf '%s' "$out" | grep -c 找不到)" "2/1"
long5; echo '{"5306":{"actor":{"__typename":"User","login":"someone"}}}' > "$GD/gql_patch_6"
out=$(cli example/ap 6 labeled); chk "同一条记录两边账号不同 → 2" "$?/$(printf '%s' "$out" | grep -c 不一致)" "2/1"
long5; jset events.json '.["6"][0].node_id = "MDEyOkxhYmVsZWRFdmVudDE="'   # 旧格式，解出来是 1，和 REST 的编号对不上
out=$(cli example/ap 6 labeled); chk "全局编号解出来和 REST 的编号不一致 → 2" "$?/$(printf '%s' "$out" | grep -c 不一致)" "2/1"
long5; jset events.json '.["6"][-2].id = 1'
out=$(cli example/ap 6 labeled); chk "补读的编号不比已读部分大 → 2" "$?/$(printf '%s' "$out" | grep -c 之后)" "2/1"
long5; jset events.json '.["6"][-2].created_at = "2027-01-01T00:00:00Z"'
out=$(cli example/ap 6 labeled unlabeled); chk "补读记录编号升序、时间却倒退 → 2" "$?/$(printf '%s' "$out" | grep -c 先后不一致)" "2/1"
long5; jset events.json '.["6"][-1].node_id = "UNLE_zzzz"'
out=$(cli example/ap 6 unlabeled); chk "认不出补读记录的编号格式 → 2" "$?/$(printf '%s' "$out" | grep -c 认不出)" "2/1"
long5; echo '{"5311":{"actor":{"login":"maint"}}}' > "$GD/gql_patch_6"
out=$(cli example/ap 6 labeled); chk "补读的一条账号缺类别 → 2（不补成普通用户）" "$?/$(printf '%s' "$out" | grep -c 账号信息不全)" "2/1"
long5; echo '{"5311":{"actor":{"__typename":"Mannequin","login":"maint"}}}' > "$GD/gql_patch_6"
out=$(cli example/ap 6 labeled); chk "补读的一条账号类别不认识 → 2" "$?/$(printf '%s' "$out" | grep -c 账号信息不全)" "2/1"
long5; echo '{"5311":{"actor":{"__typename":"User"}}}' > "$GD/gql_patch_6"
out=$(cli example/ap 6 labeled); chk "补读的一条账号缺名字 → 2" "$?/$(printf '%s' "$out" | grep -c 账号信息不全)" "2/1"
long5; jset events.json '.["6"][-2].actor = null'
out=$(cli example/ap 6 labeled); chk "账号已删（两边都给空账号）→ 照常读全，补上的这条账号为空" "$?/$(printf '%s' "$out" | jq -c '[.[310:][] | .actor]')" "0/[null]"
long5; out=$(cli example/ap 6 labeled)
chk "对照：普通用户照常补上（账号、类别原样）" "$?/$(printf '%s' "$out" | jq -c '.[310].actor')" '0/{"login":"maint","type":"User"}'
long5; touch "$GD/F_graphql_timeline"
out=$(cli example/ap 6 labeled); chk "GraphQL 读不到 → 1、stdout 为空" "$?/${#out}" "1/0"
long5; touch "$GD/F_issues_6_events"
out=$(cli example/ap 6 labeled); chk "REST 读不到 → 1、stdout 为空" "$?/${#out}" "1/0"
out=$(cli example/ap 6 bogus); chk "不认识的类型 → 用法错误 64" "$?" 64

# ═══ 二、真实样本 ═══
section "【5】真实的「编号 ↔ 全局编号」与两边响应（公开仓库 GigleAI/cavil-loop，各类型都有）"
res=$(python3 - "$SCRIPTS" "$TEST_DIR/fixtures/item-events/real-pairs.json" <<'PY'
import json, sys
sys.path.insert(0, sys.argv[1]); import item_events as m
pairs = json.load(open(sys.argv[2]))
kinds = sorted({p["kind"] for p in pairs})
dec = sum(m.decode_id(p["rest"]["node_id"]) == p["rest"]["id"] for p in pairs)
same = sum(m.same(p["rest"], m.rest_shape(p["kind"], p["gql"])) for p in pairs)
bad = [m.decode_id(x) for x in ("", "LE_", "LE_!!!", "no-underscore-not-base64!", "LE_" + "kQ")]
print(len(pairs), dec, same, ",".join(kinds), bad.count(None), len(bad))
PY
)
chk "10 对真实样本全部解码一致、两边内容一致；覆盖 6 类；5 个坏格式全认不出" "$res" "10 10 10 assigned,closed,labeled,merged,reopened,unlabeled 5 5"

# ═══ 三、调用方 ═══
lib() { env CODING_AGENT_CONFIG="$CONF" OUT="$W/out" bash -c "source '$SCRIPTS/_lib.sh'; $1" > /dev/null 2>&1; cat "$W/out" 2>/dev/null; }
section "【6】_lib.sh 的调用方在长条目上：结论来自截断点之后的记录；补不上就判不了"
fresh; mkissue 7 "autopilot"
ev 7 labeled autopilot maint; pad 7 305; ev 7 unlabeled autopilot loop-bot; pad 7 4; ev 7 labeled autopilot maint
ij=$(gh api "$R/issues/7")
chk "托管标签记录：最后一次是维护者打上（以前：判不了）" \
    "$(lib "autopilot_place_read 7 '$ij' 'issue #7'; echo \"\$?|\$AUTOPILOT_PLACE\" > \"\$OUT\"" | jq -Rr 'split("|") | .[0] + " " + (.[1] | fromjson | "\(.present) \(.lab.actor) \(.lab.idx)")')" \
    "0 true maint 310"
chk "托管交接指纹：同样读到最新的托管标签" \
    "$(lib "autopilot_fp_place 7 issue; echo \"\$?|\$AF_EVENTS\" > \"\$OUT\"" | jq -Rr 'split("|") | .[0] + " " + (.[1] | fromjson | map(select(.name == "autopilot")) | last | "\(.event) \(.id)")')" \
    "0 labeled 5311"
chk "卡住检测：最新标签事件的编号" "$(lib 'stuck_label_max_id 7 > "$OUT"')" 5311
chk "卡住检测：某编号之后的标签事件" "$(lib 'stuck_label_events_after 7 5306 > "$OUT"' | cut -f1-3 | tr '\t\n' ' ')" "5311 labeled autopilot "
chk "用量上限：标签事件" "$(lib 'usage_limit_label_events 7 > "$OUT"' | jq -c 'last')" '{"id":5311,"e":"labeled","l":"autopilot","a":"maint"}'
ev 7 closed - maint; ev 7 labeled pending/human maint
chk "关闭提醒：截断点之后的关闭也读得到" "$(lib 'closed_reminder_facts 7 > "$OUT"' | cut -d' ' -f1,4)" "5312 closed"
chk "合并后交接：截断点之后的标签事件进了现状" \
    "$(jset items.json '.["7"] += {kind:"pr", merged:true, merged_at:"2026-01-01T00:00:00Z", draft:false, head:{sha:"h", ref:"feature/issue-7", repo:{full_name:"example/ap"}}, base:{ref:"main"}}'
       touch "$GD/nosynth_7"; lib 'mf_pr_state 7 > "$OUT"' | jq -c '[.lev[] | .id] | last')" 5313
fresh; mkissue 7 "autopilot"
ev 7 labeled autopilot maint; pad 7 2
jset events.json '.["7"] += [range(320) as $i | {event:"labeled", label:{name:"x"}, actor:{login:"maint", type:"User"}, created_at:("2026-03-01T00:00:00Z" | fromdateiso8601 + $i | todateiso8601)}]'
ij=$(gh api "$R/issues/7")
out=$(lib "r=0; autopilot_place_read 7 '$ij' 'issue #7' || r=\$?; echo \"\$r|\$AUTOPILOT_REASON\" > \"\$OUT\"")
chk "记录太长 → 托管判不了（2）" "${out%%|*}" 2
has "  → 原因说清是记录太长（不是「对不上」）" "$out" "事件记录太长"
fresh 'LABEL_PENDING_BLOCKED="pending/blocked"'; mkissue 7 "pending/blocked"; mkissue 12 ""
ev 7 labeled pending/blocked loop-bot; ev 7 unlabeled pending/blocked maint; pad 7 320; ev 7 labeled pending/blocked loop-bot
jset comments.json '.["7"] = [{id: 1, user:{login:"loop-bot"}, created_at:"2027-01-01T00:00:00Z", body:"## 等前置\n\n<!-- agent-blocked-by: #12 resume=pending/agent -->"}]'
chk "等前置：这一轮等待来自截断点之后打上的等前置标签，前置没完成照常等（以前：对不上）" \
    "$(lib 'r=0; blocked_decide 7 > "$OUT" || r=$?; [ "$r" = 0 ] || echo "rc=$r" > "$OUT"' | jq -r '"\(.v) \(.event)"')" "wait 5322"
fresh 'LABEL_PENDING_REQUESTER_BOT="pending/requester-bot"' 'REQUESTER_BOT_ACCOUNT="req-bot"' 'REQUESTER_BOT_ALLOWED_ACTORS="req-bot"' \
      'REQUESTER_BOT_ORIGIN_MARKER="<!-- by-req -->"'
mkissue 7 "pending/agent"; ev 7 labeled pending/requester-bot loop-bot; pad 7 320; ev 7 labeled pending/agent maint
chk "外部需求机器人：等待之后在截断点之后打了派工标签 → 不再扣着（以前：扣着）" \
    "$(lib 'r=0; requester_bot_wait_hold 7 || r=$?; echo "$r|$REQUESTER_BOT_WAIT_REASON" > "$OUT"')" "1|"
fresh; mkissue 7 ""; ev 7 labeled a maint; pad 7 320; touch "$GD/F_graphql_timeline"
chk "补读失败 → 卡住检测判不了（1）" "$(lib 'r=0; stuck_label_max_id 7 > /dev/null || r=$?; echo $r > "$OUT"')" 1

# ═══ 四、真实轮询入口 ═══
pr_ready() {   # 普通 PR 8 等人合并，维护者在 PR 上打托管标签——打在 310 条之后
    mkissue 7 "pending/PR"
    jset items.json '.["8"] = {kind:"pr", state:"open", merged:false, draft:false, title:"t", body:"做了 X。\n\nRefs #7",
            user:{login:"loop-bot"}, updated_at:"2026-01-01T00:00:00Z", created_at:"2025-12-01T00:00:00Z",
            head:{sha:"1111111111111111111111111111111111111111", ref:"feature/issue-7", repo:{full_name:"example/ap"}},
            base:{ref:"main"}, mergeable:true, mergeable_state:"clean"}'
    jset labels.json '.["8"] = ["pending/human","autopilot"]'
    ev 8 labeled autopilot maint; ev 8 unlabeled autopilot maint                   # 很早以前托管过一次、摘掉了
    ev 8 labeled pending/human loop-bot
}
tick() { : > "$CALLS"; env CODING_AGENT_CONFIG="$CONF" bash "$SCRIPTS/agent-poll.sh" >/dev/null 2>&1; }
labels_of() { jq -r --arg n "$1" '(.[$n] // []) | sort | join(",")' "$GD/labels.json"; }
has_label() { case ",$(labels_of "$1")," in *",$2,"*) echo yes ;; *) echo no ;; esac; }
comments_with() { jq -r --arg n "$1" '(.[$n] // [])[].body' "$GD/comments.json" | grep -cF -- "$2" || true; }
log_has() { grep -cF -- "$1" "$W/state/poll.log" 2>/dev/null || true; }

section "【7】本次故障（真实轮询）：长 PR 上维护者新打的托管标签在 310 条之后 → 接手"
fresh; pr_ready; pad 8 320; ev 8 labeled autopilot maint
tick
chk "接手：PR 翻到 pending/review、摘掉 pending/human、留一条接手说明" \
    "$(has_label 8 pending/review)/$(has_label 8 pending/human)/$(comments_with 8 'autopilot-takeover pr=8')" "yes/no/1"
chk "  → 日志里没有「标签记录和当前标签对不上」" "$(log_has '和当前标签对不上')" 0
chk "到达性 · 这一轮补读了 PR 的单类时间线" "$([ "$(gql_calls)" -gt 0 ] && echo yes || echo no)" yes

section "【8】记录太长（某一类也到上限）：连续判不了 → 交人，说明不叫人「摘掉重打」，改说新开 PR"
fresh; pr_ready
jset events.json '.["8"] += [range(320) as $i | {event:"labeled", label:{name:"x"}, actor:{login:"maint", type:"User"}, created_at:("2026-03-01T00:00:00Z" | fromdateiso8601 + $i | todateiso8601)}]'
ev 8 labeled autopilot maint
tick; tick
chk "两轮：还不交人，记着判不了 2 次" "$(comments_with 8 'autopilot-takeover-unknown pr=8')/$(jq -r '.autopilot.takeover_unknown["8"] // ""' "$STATE")" "0/2"
tick
chk "第 3 轮 → 交人说明一条" "$(comments_with 8 'autopilot-takeover-unknown pr=8')" 1
chk "  → 说明写明原因是事件记录太长" "$(comments_with 8 '事件记录太长')" 1
chk "  → 说明建议新开一个 PR" "$(comments_with 8 '从同一分支新开一个 PR')" 1
chk "  → 不再叫人摘掉再亲手打一次" "$(comments_with 8 '摘掉再亲手打一次')" 0

echo
echo "item-events：$pass 通过 / $fail 失败"
report_counts "$pass" "$fail"
[ "$fail" -eq 0 ]
