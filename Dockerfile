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
# Without either, every request is answered 503 naming the setting. A private
# certificate authority on the backend origin: mount its certificate file and
# set NODE_EXTRA_CA_CERTS to its path. deploy/console/README.md has the rest.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /app ./
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
USER node
EXPOSE 8080
CMD ["sh", "-c", "exec node node_modules/next/dist/bin/next start -p \"$PORT\" -H 0.0.0.0"]
