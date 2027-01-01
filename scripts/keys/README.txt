Alpine Linux APK signing key
============================

File: alpine-devel@lists.alpinelinux.org-6165ee59.rsa.pub
Source: https://github.com/alpinelinux/alpine-make-rootfs/blob/master/alpine-make-rootfs
Key fingerprint filename: 6165ee59
SHA-256: 207e4696d3c05f7cb05966aee557307151f1f00217af4143c1bcaf33b8df733f

This is Alpine Linux's public package-signing key. The guest image builder
verifies the exact file checksum before placing it in the build container
and the generated Alpine guest image. It is used only to verify signed APK
repository indexes and packages. No signature verification is disabled.
