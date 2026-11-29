FROM node:18

RUN apt-get update && apt-get install -y graphicsmagick && apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json /app/package.json
COPY package-lock.json /app/package-lock.json
RUN npm install
COPY . /app

ENV PANEL_PORT=3010
EXPOSE 3010

VOLUME [ "/app/credentials" ]
VOLUME [ "/app/instances" ]
VOLUME [ "/app/logs" ]
VOLUME [ "/app/maps" ]
VOLUME [ "/app/data" ]

# /healthz: Discord + Rust+ + БД. 503, если Discord не готов или БД недоступна.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PANEL_PORT||3010)+'/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

# node напрямую (а не npm start), чтобы SIGTERM доходил до процесса и срабатывал graceful shutdown
STOPSIGNAL SIGTERM
CMD ["node", "-r", "ts-node/register/transpile-only", "index.ts"]
