FROM mcr.microsoft.com/playwright:v1.59.1-noble

WORKDIR /app

# Backend dependencies. We deliberately keep dev deps OFF for the backend —
# tsx is a runtime dep so it's still installed.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# UI dependencies. The UI build needs vite (devDep), so install everything.
# We set NODE_ENV=production *after* the build below.
COPY ui/package.json ui/package-lock.json ./ui/
RUN cd ui && npm ci

# Build UI bundle → /app/dist-ui
COPY ui/ ./ui/
RUN cd ui && npm run build

# Backend source
COPY . .

# Strip the UI's node_modules — the bundle is in /app/dist-ui already.
RUN rm -rf ui/node_modules

# Writable dirs for runtime artifacts (Docker volumes mount over these in compose).
RUN mkdir -p /app/baselines /app/output

# Production env applies from here on. The build steps above needed devDeps,
# but at runtime we want the smaller surface area.
ENV NODE_ENV=production

EXPOSE 3050

# tsx is a regular dep, so it's in node_modules/.bin. Calling the binary
# directly avoids any `npx` lookup at container start.
CMD ["./node_modules/.bin/tsx", "src/server.ts"]
