#!/bin/zsh
# The sign-in page and the signed-out gate in a real browser: a PRODUCTION console build, the journeys stack in its OIDC lane and
# the Entra stand-in, on a slow connection. Makes and drops its own scratch database; uses the journeys ports 8595-8599 and 3209.
#
#   JOURNEY_BACKEND_TREE=<backend> JOURNEY_PY=<python> JOURNEY_DB_SERVER=<postgres, no database> PGPASSWORD=... \
#   PLAYWRIGHT=<folder holding node_modules/playwright-core> [CHROMIUM=<executable>] tests/signin/run.sh <folder for screenshots and results>
#
# LANE=iap runs the Identity-Aware Proxy half instead (the IAP stand-in in front).
set -u
HERE=${0:A:h}; export CONSOLE_TREE=${HERE:h:h}; OUT=${1:?a folder for the screenshots and results}
: ${JOURNEY_BACKEND_TREE:?} ${JOURNEY_PY:?} ${JOURNEY_DB_SERVER:?} ${PLAYWRIGHT:?}
export JOURNEY_CONSOLE_TREE=$CONSOLE_TREE JOURNEY_CONSOLE_MODE=prod JOURNEY_DB_PREFIX=signin_ PYTHONPATH=$JOURNEY_BACKEND_TREE JOURNEY_SIGN_IN=${${LANE:-oidc}/entra/oidc}
[ -n "${NO_BUILD:-}" ] || (cd $CONSOLE_TREE && npx next build) || exit 1
STACK="$JOURNEY_BACKEND_TREE/tests/journeys/stack.py"
$JOURNEY_PY $STACK up || exit 1
trap '$JOURNEY_PY $STACK down' EXIT
mkdir -p $OUT; node $HERE/browser.mjs ${OUT:A}
