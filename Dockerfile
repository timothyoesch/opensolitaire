# --- build the static Nuxt SPA (platform-independent, so build it natively once) ---
FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
# The public URL is filled in when the container starts (see docker/entrypoint.sh)
RUN SITE_URL="__SITE_URL__" pnpm generate

# --- PocketBase serves the API, realtime and the static app ---
FROM alpine:3.22
ARG PB_VERSION=0.40.6
ARG TARGETARCH
RUN apk add --no-cache ca-certificates \
 && wget -q "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${TARGETARCH:-amd64}.zip" -O /tmp/pb.zip \
 && unzip -q /tmp/pb.zip -d /pb && rm /tmp/pb.zip
COPY pb/pb_migrations /pb/pb_migrations
COPY --from=web /web/.output/public /pb/pb_public
# keep the HTML pages as templates; the entrypoint renders them with SITE_URL on every start
RUN mkdir /pb/templates && cp /pb/pb_public/*.html /pb/templates/
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
ENV SITE_URL=""
EXPOSE 8090
VOLUME /pb/pb_data
ENTRYPOINT ["/entrypoint.sh"]
