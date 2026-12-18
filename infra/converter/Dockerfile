# Optional service: converts old Office and OpenDocument files (.doc, .xls, .ppt, .odt, .ods, .odp, .rtf)
# to the modern formats GleamSuite imports, and makes PDF files for "Download as PDF". Off by default; see "Old Office formats" in the README.
FROM node:24-alpine
RUN apk add --no-cache libreoffice-writer libreoffice-calc libreoffice-impress ttf-dejavu ttf-liberation
WORKDIR /app
COPY server.mjs .
USER node
ENV HOME=/tmp
EXPOSE 8080
CMD ["node", "server.mjs"]
