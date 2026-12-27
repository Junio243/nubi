# Local patch to `screenshots` 0.8.10

This directory is the crates.io release `screenshots` 0.8.10, unchanged except for the fixes
described here. It is wired in with `[patch.crates-io]` in `../../Cargo.toml`.

- **Upstream:** <https://github.com/nashaofu/screenshots-rs> (Apache-2.0). The crate is retired:
  its own package description reads "Move to XCap", so no upstream release will fix this.
- **Archive:** `screenshots-0.8.10.crate`, sha256
  `038df8746dbf7d8b70715d638470db956794e0f3d08608e4197f4053c2da1620` (the checksum that
  `Cargo.lock` recorded before the patch). Only `Cargo.toml`, `LICENSE`, `README.md` and `src/`
  are kept.
- **Changed files** include `Cargo.toml`, `src/linux/wayland.rs` and `src/linux/wayland_screenshot.rs`.

## Linux capture dependencies

The wlroots fallback uses libwayshot 0.10 without optional codecs, EGL or screencasting.
It receives the logical region before scaling. GNOME and the desktop portal still receive
device pixels. The RGBA buffer moves between image 0.25 and 0.24 without re-encoding.
This removes the old memmap2 and quick-xml paths and the three associated audit exceptions.
When testing on Wayland, check a full display and a subregion on a scaled secondary monitor.

## The build failure

On Linux with current stable Rust the crate failed to compile in GitHub Actions:

```
error[E0277]: the trait bound `!: ReadAll` is not satisfied
  --> screenshots-0.8.10/src/linux/wayland_screenshot.rs:70:11
  |     proxy.method_call(
  |           ^^^^^^^^^^^^ the trait `ReadAll` is not implemented for `!`
help: you might have intended to use the type `()` here instead
```

Both calls discard the reply (`proxy.method_call(...)?;`), so nothing constrains the generic
return type `R: ReadAll`. With the never-type fallback changes in rustc (rust-lang/rust#148922)
that unconstrained type now falls back to `!` instead of `()`, which does not implement
`ReadAll`. Only the Linux target compiles this file, which is why Windows and macOS were green.

## The fix

State the intended return type explicitly: `proxy.method_call::<(), _, _, _>(...)`.
The generic order of `dbus`'s `method_call` is `method_call<R, A, I, M>` — reply type first —
so the `()` goes in the **first** slot. (An earlier iteration of this patch wrote
`::<_, _, (), _>`, which types the *interface* parameter instead and fails the build with
`` `Interface<'_>: From<()>` is not satisfied ``.) The behaviour is otherwise the same as
before the rustc change, when `()` was inferred.

## Replacing this crate

The maintained successor is [`xcap`](https://crates.io/xcap). Version 0.10.2 was evaluated and
not adopted yet because it would change what Nubi needs in ways that deserve their own change:

- it is published with git dependencies (`libwayshot-xcap` from a git branch) and relies on a
  `[patch.crates-io]` for `xcb` that is ignored when `xcap` is used as a dependency;
- on Linux it links PipeWire dynamically, so the binary would not load on systems without
  `libpipewire-0.3` unless the packages declare that dependency;
- it pulls in the xdg-desktop-portal, PipeWire and ScreenCaptureKit stacks on every platform.

Until that move is made, keep this directory in sync with the upstream release it came from and
list any further local change here.
