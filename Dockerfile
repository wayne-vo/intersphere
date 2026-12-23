# Base image as an argument: CI pulls it from Docker's official ECR Public mirror (Docker Hub pulls failed on the runners).
ARG NODE_IMAGE=node:24-alpine

# Everything with npm runs on the builder's own platform: the results are plain JavaScript and the same for every
# platform, and npm under emulation (arm64 on an amd64 runner) is slow; one image build never got past it.
# ---- Build ---------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

# ---- Server packages (no install scripts: they would only compile ssh2's optional extras for one platform) -------
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS packages
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --ignore-scripts --workspace server --include-workspace-root=false

# ---- Runtime -------------------------------------------------------------------
FROM ${NODE_IMAGE}
ARG INTERSPHERE_VERSION=dev
ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning \
    INTERSPHERE_VERSION=${INTERSPHERE_VERSION} \
    DATA_DIR=/data \
    PORT=3000
WORKDIR /app
# smbclient for SMB drives (SMB2/3 with signing and encryption).
RUN apk add --no-cache samba-client
COPY --from=packages /app ./
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
COPY server/templates server/templates
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
