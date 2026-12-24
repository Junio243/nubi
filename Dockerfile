# Optional Nubi Cloud image: headless daemon, local-first data volume, authenticated remote gateway.
FROM rust:1.85-bookworm AS build
WORKDIR /src
COPY src-tauri ./src-tauri
RUN cargo build --manifest-path src-tauri/Cargo.toml --release --no-default-features --bin nubi-daemon

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/src-tauri/target/release/nubi-daemon /usr/local/bin/nubi-daemon
ENV NUBI_DATA_DIR=/data
ENV NUBI_DISABLE_OS_KEYCHAIN=1
VOLUME ["/data"]
EXPOSE 1425
USER 1000:1000
CMD ["nubi-daemon"]
