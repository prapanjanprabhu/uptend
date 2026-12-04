FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci || npm install

COPY . .

# NEXT_PUBLIC_* values are baked into the browser bundle at build time, so they
# are build arguments here (docker-compose passes them from .env).
ARG NEXT_PUBLIC_CONTROL_PLANE_URL=http://localhost:18081
ARG CONTROL_PLANE_INTERNAL_URL=http://control-plane:18081
ENV NEXT_PUBLIC_CONTROL_PLANE_URL=$NEXT_PUBLIC_CONTROL_PLANE_URL \
    CONTROL_PLANE_INTERNAL_URL=$CONTROL_PLANE_INTERNAL_URL \
    NEXT_TELEMETRY_DISABLED=1

# Production build: every page is compiled once here, not on first visit. The
# development server (`next dev`) compiles on demand and made each first click
# take seconds.
RUN npm run build

ENV NODE_ENV=production

EXPOSE 3000

CMD ["npm", "run", "start", "--", "-H", "0.0.0.0"]
