# Input is the effective rules for main, including inherited active rules.
# Multiple rulesets accumulate. A separate update restriction still blocks a PR.
def has_rule($kind): any(.[]; .type == $kind);
def required_check($context):
  any(.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[];
      .context == $context and .integration_id == 15368);

[
  if has_rule("update") then "Restrict updates requires a bypass even for a PR" else empty end,
  (["required_signatures", "creation", "deletion", "non_fast_forward"][] as $kind
    | if has_rule($kind) then empty else "Missing rule \($kind)" end),
  if any(.[]; .type == "pull_request" and .parameters.required_review_thread_resolution == true)
    then empty else "Require PRs with resolved conversations" end,
  if all(.[] | select(.type == "pull_request"); .parameters.allowed_merge_methods | index("squash"))
    then empty else "Squash is unavailable" end,
  if any(.[]; .type == "required_status_checks" and .parameters.strict_required_status_checks_policy == true)
    then empty else "Require an up-to-date branch" end,
  (["✅ CI Passed", "lighthouse", "🎭 E2E Tests"][] as $name
    | if required_check($name) then empty else "Missing GitHub Actions check \($name)" end),
  if any(.[] | select(.type == "code_scanning") | .parameters.code_scanning_tools[];
         .tool == "CodeQL" and
         (.security_alerts_threshold | IN("critical", "high_or_higher", "high_and_higher", "medium_or_higher", "medium_and_higher", "all")) and
         (.alerts_threshold | IN("errors", "errors_and_warnings", "all")))
    then empty else "Require CodeQL security and standard alert protection" end
] | if length == 0 then true else error(join(" / ")) end
