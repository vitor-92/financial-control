# syntax=docker/dockerfile:1.7
#
# The only server of the project: forwards Open Finance requests to Pluggy with our credentials.
# It has no database, no volume and no request log. See docs/adr/0010-gateway-sem-dados.md.

FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
# Cargo needs every workspace member present, even the ones this image does not build.
COPY src-tauri src-tauri
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p finance-gateway \
 && cp target/release/finance-gateway /finance-gateway

# No shell and no package manager; it brings the certificate authorities needed for HTTPS.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /finance-gateway /finance-gateway
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["/finance-gateway", "health"]
ENTRYPOINT ["/finance-gateway"]
