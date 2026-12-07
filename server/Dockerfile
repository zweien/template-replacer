FROM node:22-alpine

WORKDIR /srv

# 依赖（构建机需可联网；离线交付见 DEPLOY.md 的镜像导入流程）
COPY app/package.json app/package-lock.json ./app/
COPY server/package.json server/package-lock.json ./server/
RUN cd app && npm ci --omit=dev && cd ../server && npm ci --omit=dev

# 代码与静态资源
COPY app/lib ./app/lib
COPY server/server.js ./server/server.js
COPY server/public ./server/public

# 数据目录（volume 持久化）
RUN mkdir -p /srv/data
VOLUME /srv/data

ENV PORT=8787
ENV DATA_DIR=/srv/data
EXPOSE 8787

WORKDIR /srv/server
CMD ["node", "server.js"]
