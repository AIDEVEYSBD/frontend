# The Saros console: the pages, served by Next.js. It keeps no data
# and no session, and decides nothing. Every /api request goes to the
# platform's service at BACKEND_ORIGIN with its headers unchanged; the service
# verifies the Google Identity-Aware Proxy assertion on each one and answers
# sign-in itself.
#
#   docker build -t agentfactory-console .
#   docker run -p 8080:8080 \
#     -e PUBLIC_ORIGIN=https://THE-ADDRESS-PEOPLE-WILL-USE \
#     -e BACKEND_ORIGIN=http://THE-SERVICE:8080 agentfactory-console
#
# Nothing about a deployment is built in: PUBLIC_ORIGIN and BACKEND_ORIGIN are
# read on every request, so one image (one digest) serves every environment.
# Both stages start from one pinned base image (by digest), so a rebuild of the
# same tree starts from the same bytes.
# Without either, every request is answered 503 naming the setting. A private
# certificate authority on the backend origin: mount its certificate file and
# set NODE_EXTRA_CA_CERTS to its path. deploy/console/README.md has the rest.

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
RUN npm run build

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /app
COPY --from=build --chown=node:node /app ./
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
USER node
EXPOSE 8080
CMD ["sh", "-c", "exec node node_modules/next/dist/bin/next start -p \"$PORT\" -H 0.0.0.0"]
