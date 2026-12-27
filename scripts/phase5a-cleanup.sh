#!/usr/bin/env bash
# Only the uniquely reserved disposable GitHub Actions stack. No hosted DB.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${GITHUB_REPOSITORY:-}" = niranjanbangari54-coder/CRM_DASHBOARD
test "${GITHUB_REF:-}" = refs/heads/phase-5a-prelaunch-test
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test -z "${DOCKER_HOST:-}${DOCKER_CONTEXT:-}"
test -n "${RUNNER_TEMP:-}"
if ! test -f "$RUNNER_TEMP/phase5a-test-stack-owned"; then
  echo "No test stack reserved by this job; nothing removed."
  exit 0
fi
network=crm-ci-phase5a
if test -e supabase/config.toml || test -e supabase/config.jsonc || test -e supabase/config.json; then
  if ! supabase stop --no-backup > "$RUNNER_TEMP/phase5a-db-stop.txt" 2>&1; then
    echo "CLI stop incomplete; checking exact disposable resources."
  fi
fi
# Names must match the unique repo-local Supabase project. The job starts
# only if there were no Supabase containers or test network before reservation.
if docker network inspect "$network" >/dev/null 2>&1; then
  endpoints="$(docker network inspect "$network" --format '{{range $id, $c := .Containers}}{{println $id $c.Name}}{{end}}')"
  while read -r id name; do
    test -n "$id" || continue
    [[ "$id" =~ ^[0-9a-f]{64}$ && "$name" =~ ^supabase_[a-zA-Z0-9_-]+_CRM_DASHBOARD$ ]] || { echo 'Unexpected endpoint; refusing removal'; exit 1; }
    if docker container inspect "$id" >/dev/null 2>&1; then
      docker rm -f -v "$id" >/dev/null
    else
      docker network disconnect -f "$network" "$name"
    fi
  done <<< "$endpoints"
fi
# Target only the verified local project name, which did not exist before launch.
while IFS= read -r name; do
  test -n "$name" || continue
  [[ "$name" =~ ^supabase_[a-zA-Z0-9_-]+_CRM_DASHBOARD$ ]] || { echo 'Unexpected container; refusing removal'; exit 1; }
  docker rm -f -v "$name" >/dev/null
done < <(docker ps -a --format '{{.Names}}' | grep '^supabase_' || true)
while IFS= read -r volume; do
  test -n "$volume" || continue
  [[ "$volume" =~ ^supabase_[a-zA-Z0-9_-]+_CRM_DASHBOARD$ ]] || { echo 'Unexpected volume; refusing removal'; exit 1; }
  docker volume rm "$volume" >/dev/null
done < <(docker volume ls --format '{{.Name}}' | grep '^supabase_' || true)
if docker network inspect "$network" >/dev/null 2>&1; then
  for i in 1 2 3 4 5; do
    docker network rm "$network" >/dev/null 2>&1 && break
    sleep 1
  done
fi
if docker network inspect "$network" >/dev/null 2>&1; then echo 'Test network removal not verified'; exit 1; fi
test -z "$(docker ps -a --format '{{.Names}}' | grep '^supabase_' || true)"
test -z "$(docker volume ls --format '{{.Name}}' | grep '^supabase_' || true)"
rm -f "$RUNNER_TEMP/phase5a-db-start.txt" "$RUNNER_TEMP/phase5a-db-stop.txt" "$RUNNER_TEMP/phase5a-one-attempt.json"
echo "PASS: disposable test containers, volumes and network removed"
