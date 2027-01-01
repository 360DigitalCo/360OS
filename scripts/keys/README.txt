Alpine Linux APK signing keys
==============================

The guest image builder targets Alpine aarch64. It pins this key from
Alpine's official aports repository:

File: alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub
Source: https://github.com/alpinelinux/aports/blob/master/main/alpine-keys/alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub
SHA-512: 51a5ec21283fe218809b2325202e1f8c9b2551705db48254b9d48a04f4ed0075de51e9886c4704647ffb309fd32d9850d14013848a53038039e85011251fe1cc

The scripts also retain Alpine's x86_64 key for reference:

File: alpine-devel@lists.alpinelinux.org-6165ee59.rsa.pub
Source: https://github.com/alpinelinux/aports/blob/master/main/alpine-keys/alpine-devel@lists.alpinelinux.org-6165ee59.rsa.pub
SHA-256: 207e4696d3c05f7cb05966aee557307151f1f00217af4143c1bcaf33b8df733f

The build checks the selected key's published checksum before using it.
APK index and package signature verification remains enabled throughout
the build.
