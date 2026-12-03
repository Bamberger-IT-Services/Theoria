FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node package.json package-lock.json server.mjs domain.mjs ai.mjs auth.mjs secrets.mjs log.mjs help.mjs storage.mjs netguard.mjs export.mjs transfer.mjs targets.mjs distribution.mjs THREE-LICENSE.txt ./
# Einzige Abhängigkeit: ssh2 für SFTP, Version aus dem Lockfile. Ohne Skripte und ohne optionale
# Pakete: ssh2 läuft dann in reinem JavaScript, das Image braucht keine Build-Werkzeuge.
RUN npm ci --omit=dev --omit=optional --ignore-scripts && npm cache clean --force
COPY --chown=node:node public ./public
# Hilfe im Editor: Anleitungen und ihre Bilder
COPY --chown=node:node docs/anleitungen ./docs/anleitungen
COPY --chown=node:node docs/bilder ./docs/bilder
RUN mkdir /data && chown node:node /data
USER node
# Ohne ADMIN_PORT: ein Port (PORT) für alles, wie bisher (lokale Vorschau).
# Mit ADMIN_PORT (deploy/compose.proxy.yaml): PUBLIC_PORT 3010 nur Rundgänge, ADMIN_PORT 3011 Verwaltung.
# Schreibt nur nach /data (read_only-tauglich, /tmp optional als tmpfs).
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3010 DATA_DIR=/data
EXPOSE 3010 3011
# Basis-Pfad: BASE_PATH=/rundgang betreibt den Dienst unter <Adresse>/rundgang (leer = Wurzel). Der Proxy muss den
# Pfad unverändert weiterreichen. Der Healthcheck fragt ${BASE_PATH}/health ab.
ENV BASE_PATH=""
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["node", "-e", "const b=(process.env.BASE_PATH||'').replace(/\\/+$/,'');fetch('http://127.0.0.1:'+(process.env.PORT||3010)+b+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
