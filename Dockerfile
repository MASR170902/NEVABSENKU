FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
RUN apk add --no-cache mariadb-client
COPY . .
EXPOSE 3000
CMD ["npm", "start"]
