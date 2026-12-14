FROM node@sha256:152aceace5c03e2597988763165ee33e3fd3633636db0fc983cd2e126b02cfde
WORKDIR /app
COPY native-source/ /app/
RUN npm ci --ignore-scripts --no-audit --fund=false && npm run build --workspace=mcp && cp mcp/src/data/toolGuide.md mcp/dist/data/toolGuide.md
COPY stdio-bootstrap.mjs /opt/stdio-bootstrap.mjs
USER node
ENTRYPOINT ["node","/opt/stdio-bootstrap.mjs"]
