#!/usr/bin/env bash
# Phase W-1: build the program and its IDL (inside WSL Ubuntu). The IDL is copied to
# solana/idl/, where the app's tests check the hand-written client against it.
. "$(dirname "${BASH_SOURCE[0]}")/wsl-env.sh"
anchor build --arch "$SBPF_ARCH"
cp "$CARGO_TARGET_DIR/idl/beryl_names.json" "$SOLANA_DIR/idl/beryl_names.json"
ls -la "$CARGO_TARGET_DIR/deploy" "$SOLANA_DIR/idl"
