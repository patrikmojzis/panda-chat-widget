# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@11.1.3 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.browser.json tsconfig.node.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/console/package.json apps/console/package.json
COPY apps/widget-ui/package.json apps/widget-ui/package.json
COPY packages/loader/package.json packages/loader/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY examples/basic-html/package.json examples/basic-html/package.json

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile

COPY . .
RUN pnpm build
RUN pnpm --filter @panda-chat-widget/server deploy --prod --legacy /release/apps/server

FROM node:24-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app/apps/server

RUN addgroup -S widget && adduser -S -G widget widget

COPY --from=build --chown=widget:widget /release/apps/server/ ./
COPY --from=build --chown=widget:widget /workspace/apps/console/dist/ ../console/dist/
COPY --from=build --chown=widget:widget /workspace/apps/widget-ui/dist/ ../widget-ui/dist/
COPY --from=build --chown=widget:widget /workspace/packages/loader/dist/ ../../packages/loader/dist/
COPY --from=build --chown=widget:widget /workspace/examples/basic-html/dist/ ../../examples/basic-html/dist/

USER widget
EXPOSE 3000

CMD ["node", "dist/main.js"]
