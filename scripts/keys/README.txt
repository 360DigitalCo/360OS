Alpine Linux APK signing keys
==============================

The guest image builder targets Alpine aarch64. It pins this key from
Alpine's official aports repository:

File: alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub
Source: https://github.com/alpinelinux/aports/blob/master/main/alpine-keys/alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub
SHA-256: d11f6b21c61b4274e182eb888883a8ba8acdbf820dcc7a6d82a7d9fc2fd2836d

The scripts also retain Alpine's x86_64 key for reference:

File: alpine-devel@lists.alpinelinux.org-6165ee59.rsa.pub
Source: https://github.com/alpinelinux/aports/blob/master/main/alpine-keys/alpine-devel@lists.alpinelinux.org-6165ee59.rsa.pub
SHA-256: 207e4696d3c05f7cb05966aee557307151f1f00217af4143c1bcaf33b8df733f

The build checks the selected file's SHA-256 before using it. APK index and
package signature verification remains enabled throughout the build.
