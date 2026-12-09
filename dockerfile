# syntax=docker/dockerfile:1.4
# Next 16 needs Node >= 20.9.
FROM node:22

WORKDIR /app/zoon-clone

# Install deps first for better layer caching.
COPY package.json package-lock.json ./
RUN npm ci

COPY . /app/zoon-clone/

# .env is excluded by .dockerignore so secrets never land in an image layer.
# `next build` still needs it (NEXT_PUBLIC_* are inlined at build time), so it
# is mounted only for this step as a BuildKit secret:
#   docker build --secret id=dotenv,src=.env -t singalong .
# At runtime supply the same values again:
#   docker run --env-file .env -p 4100:4100 singalong
#   (compose: `env_file: .env`)
RUN --mount=type=secret,id=dotenv,target=/app/zoon-clone/.env \
    npm run build

ENV NODE_ENV=production
EXPOSE 4100

CMD [ "npm", "run", "start" ]
