# Arbio guest-page sandbox: the guest reservation page filled from data/*.json.
FROM node:22-alpine
WORKDIR /app
COPY data ./data
COPY sandbox ./sandbox
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
USER node
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "sandbox/server.mjs"]
