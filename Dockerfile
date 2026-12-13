# Container image for Vercel (Container runtime) or Railway, Render, Fly.io.
# The Playwright image ships Chromium.
# Keep the image tag in step with the playwright-core version in package.json.
FROM mcr.microsoft.com/playwright:v1.66.0-noble

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .

# Vercel's container runtime sends traffic to port 80 by default.
ENV NODE_ENV=production PORT=80
EXPOSE 80
CMD ["node", "server/server.js"]
