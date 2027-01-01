# The relay for iPhone notifications, by itself. It needs nothing else of Fenir and no packages.
#   docker build -t fenir-relay packages/relay
FROM node:26-alpine
WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8090
CMD ["node", "src/main.ts"]
