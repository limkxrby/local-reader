# Local Reader 2.0.0 release materials

| File | Contents |
| --- | --- |
| [STORE-LISTING.md](STORE-LISTING.md) | Name, summary, detailed description, category, release notes, URLs |
| [PRIVACY-AND-PERMISSIONS.md](PRIVACY-AND-PERMISSIONS.md) | Single purpose, permission justifications, privacy-practices facts |
| [MANUAL-CHECKS.md](MANUAL-CHECKS.md) | Checks that need a person: native prompts, branded Chrome, screen reader, companions |
| [VERIFICATION.md](VERIFICATION.md) | Phase 5 verification: test results, upgrade, real-world extraction, security, package |

## Building the package and images

Not stored in git (ZIPs are ignored). From the repository root, with Node.js 24:

```sh
npm ci
npm run check            # typecheck, unit tests, production build into dist/
npx playwright test      # end-to-end suites (needs Playwright Chromium)
cd dist && tar -a -cf ../../../outputs/chrome-web-store-kit-2.0.0/local-reader-2.0.0.zip * && cd ..
LOCAL_READER_STORE_KIT=../../outputs/chrome-web-store-kit-2.0.0 npx playwright test store-kit
```

`tar -a` (bsdtar, built into Windows 10+) writes a ZIP with `manifest.json` at the root and
forward-slash paths. Upload only `local-reader-2.0.0.zip`, not the whole kit folder.

Store images in the kit: `screenshots/01-…05-*.png` (1280×800, real extension UI with demo
content, upload in order), `raw-screenshots/` (uncaptioned alternatives; do not upload both),
`promo-small-440x280.png`, `promo-marquee-1400x560.png`, `store-icon-128.png`.
