FROM node:22-alpine
WORKDIR /app
COPY . .
RUN mkdir -p /datos && chown node /datos
USER node
ENV PORT=3000 ARCHIVO_DATOS=/datos/mibus.json
VOLUME /datos
EXPOSE 3000
CMD ["node", "servidor/index.js"]
