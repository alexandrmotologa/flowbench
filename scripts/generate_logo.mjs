import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Resvg } = require('B:/workgit/node_modules/@resvg/resvg-js');

function buildLogoSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="squircle-clip">
      <rect x="24" y="24" width="976" height="976" rx="220" />
    </clipPath>

    <linearGradient id="cyan-optics" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00f5ff" />
      <stop offset="55%" stop-color="#38bdf8" />
      <stop offset="100%" stop-color="#0284c7" />
    </linearGradient>

    <linearGradient id="emerald-pareto" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#34d399" />
      <stop offset="100%" stop-color="#059669" />
    </linearGradient>

    <linearGradient id="facet-silver" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#cbd5e1" />
      <stop offset="100%" stop-color="#94a3b8" />
    </linearGradient>

    <linearGradient id="facet-hi" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#64748b" />
      <stop offset="100%" stop-color="#475569" />
    </linearGradient>

    <linearGradient id="facet-light" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#475569" />
      <stop offset="100%" stop-color="#334155" />
    </linearGradient>

    <linearGradient id="facet-mid" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#334155" />
      <stop offset="100%" stop-color="#1e293b" />
    </linearGradient>

    <linearGradient id="facet-dark" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e293b" />
      <stop offset="100%" stop-color="#0f172a" />
    </linearGradient>

    <linearGradient id="facet-deep" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a" />
      <stop offset="100%" stop-color="#050811" />
    </linearGradient>

    <filter id="subtle-shadow" x="-10%" y="-10%" width="120%" height="120%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000000" flood-opacity="0.14" />
    </filter>
  </defs>

  <!-- Luxury White Squircle Container -->
  <rect x="24" y="24" width="976" height="976" rx="220" fill="#ffffff" stroke="#e2e8f0" stroke-width="6" />

  <g clip-path="url(#squircle-clip)">
    <g transform="translate(512, 512)" filter="url(#subtle-shadow)">

      <!-- Hexagonal Architectural Gateway Frame -->
      <polygon points="
        0,-395
        342,-197
        342,197
        0,395
        -342,197
        -342,-197
      " fill="none" stroke="#0f172a" stroke-width="36" stroke-linejoin="round" />

      <!-- Inner Dashed Telemetry Frame -->
      <polygon points="
        0,-355
        307,-177
        307,177
        0,355
        -307,177
        -307,-177
      " fill="none" stroke="#0284c7" stroke-width="3.5" opacity="0.38" stroke-dasharray="16, 12" />

      <!-- 100% Watertight Solid Base Silhouette (Tapered Fox Head + Cheek Ruff + Chest Collar) -->
      <path d="
        M 0,-188
        L 78,-182
        L 232,-316
        L 246,-116
        L 304,10
        L 190,118
        L 132,238
        L 0,312
        L -132,238
        L -190,118
        L -304,10
        L -246,-116
        L -232,-316
        L -78,-182
        Z
      " fill="#050811" />

      <!-- Tall Pointed Fox Ears -->
      <polygon points="-78,-182 -232,-316 -246,-116" fill="url(#facet-dark)" />
      <polygon points="78,-182 232,-316 246,-116" fill="url(#facet-mid)" />
      <polygon points="-108,-172 -212,-278 -220,-120" fill="url(#facet-mid)" />
      <polygon points="108,-172 212,-278 220,-120" fill="url(#facet-light)" />
      <polygon points="-134,-166 -196,-244 -194,-126" fill="url(#cyan-optics)" opacity="0.72" />
      <polygon points="134,-166 196,-244 194,-126" fill="url(#cyan-optics)" opacity="0.88" />

      <!-- Crown & Forehead -->
      <polygon points="0,-188 -78,-182 0,-102" fill="url(#facet-light)" />
      <polygon points="0,-188 78,-182 0,-102" fill="url(#facet-hi)" />
      <polygon points="-78,-182 -148,-108 0,-102" fill="url(#facet-mid)" />
      <polygon points="78,-182 148,-108 0,-102" fill="url(#facet-light)" />
      <polygon points="-78,-182 -246,-116 -148,-108" fill="url(#facet-dark)" />
      <polygon points="78,-182 246,-116 148,-108" fill="url(#facet-mid)" />

      <!-- Flared Fox Cheek Ruffs (Wide Lateral Sweep) -->
      <polygon points="-148,-108 -246,-116 -304,10" fill="url(#facet-deep)" />
      <polygon points="148,-108 246,-116 304,10" fill="url(#facet-dark)" />
      <polygon points="-148,-108 -304,10 -170,-16" fill="url(#facet-mid)" />
      <polygon points="148,-108 304,10 170,-16" fill="url(#facet-light)" />
      <polygon points="-170,-16 -304,10 -190,118" fill="url(#facet-silver)" />
      <polygon points="170,-16 304,10 190,118" fill="url(#facet-silver)" opacity="0.92" />

      <!-- Upper Nasal Bridge & Eye Brow Plates -->
      <polygon points="0,-102 -148,-108 -56,-40" fill="url(#facet-mid)" />
      <polygon points="0,-102 148,-108 56,-40" fill="url(#facet-light)" />
      <polygon points="0,-102 -56,-40 0,68" fill="url(#facet-light)" />
      <polygon points="0,-102 56,-40 0,68" fill="url(#facet-hi)" />

      <!-- Keen Almond Eyes (Alert Upward Slant, Clean Cyan Optics) -->
      <polygon points="-58,-48 -144,-90 -96,-22" fill="#050811" />
      <polygon points="-66,-50 -132,-83 -97,-28" fill="url(#cyan-optics)" />
      <polygon points="-92,-58 -106,-70 -98,-38" fill="#050811" />
      <polygon points="-79,-56 -85,-62 -81,-50" fill="#ffffff" opacity="0.9" />

      <polygon points="58,-48 144,-90 96,-22" fill="#050811" />
      <polygon points="66,-50 132,-83 97,-28" fill="url(#cyan-optics)" />
      <polygon points="92,-58 106,-70 98,-38" fill="#050811" />
      <polygon points="79,-56 85,-62 81,-50" fill="#ffffff" opacity="0.9" />

      <!-- Tapered Fox Snout & Silver Cheek Fur -->
      <polygon points="-56,-40 -170,-16 -78,64" fill="url(#facet-hi)" />
      <polygon points="56,-40 170,-16 78,64" fill="url(#facet-hi)" />
      <polygon points="-170,-16 -190,118 -78,64" fill="url(#facet-silver)" opacity="0.88" />
      <polygon points="170,-16 190,118 78,64" fill="url(#facet-silver)" opacity="0.82" />

      <!-- Elongated Tapered Muzzle Ridge -->
      <polygon points="0,68 -56,-40 -78,64" fill="url(#facet-light)" />
      <polygon points="0,68 56,-40 78,64" fill="url(#facet-hi)" />
      <polygon points="0,68 -78,64 -44,132" fill="url(#facet-silver)" />
      <polygon points="0,68 78,64 44,132" fill="url(#facet-silver)" opacity="0.92" />
      <polygon points="0,68 -44,132 0,152" fill="url(#facet-hi)" />
      <polygon points="0,68 44,132 0,152" fill="url(#facet-light)" />

      <!-- Sharp Pointed Obsidian Fox Nose Tip -->
      <polygon points="0,108 -28,128 0,164 28,128" fill="#050811" />
      <polygon points="0,112 -18,125 0,134 18,125" fill="#475569" opacity="0.65" />

      <!-- Neck & Chest Collar Framing Pareto Core -->
      <polygon points="-78,64 -190,118 -132,238" fill="url(#facet-dark)" />
      <polygon points="78,64 190,118 132,238" fill="url(#facet-mid)" />
      <polygon points="-78,64 -132,238 -44,132" fill="url(#facet-mid)" />
      <polygon points="78,64 132,238 44,132" fill="url(#facet-light)" />
      <polygon points="0,164 -44,132 -132,238" fill="url(#facet-deep)" />
      <polygon points="0,164 44,132 132,238" fill="url(#facet-dark)" />
      <polygon points="0,164 -132,238 0,312" fill="url(#facet-dark)" />
      <polygon points="0,164 132,238 0,312" fill="url(#facet-mid)" />

      <!-- Chest Pareto Diamond Core (Cost/Accuracy Balance) -->
      <polygon points="0,204 -36,248 0,292 36,248" fill="#050811" stroke="#38bdf8" stroke-width="2.5" />
      <polygon points="0,214 -23,248 0,282" fill="url(#cyan-optics)" />
      <polygon points="0,214 23,248 0,282" fill="url(#emerald-pareto)" />

    </g>
  </g>
</svg>`;
}

const outDir = path.resolve(process.cwd(), 'docs/images');
fs.mkdirSync(outDir, { recursive: true });

const svg = buildLogoSvg();
fs.writeFileSync(path.join(outDir, 'logo.svg'), svg, 'utf8');

const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1024 } });
fs.writeFileSync(path.join(outDir, 'logo.png'), resvg.render().asPng());
console.log('Regenerated docs/images/logo.svg and docs/images/logo.png (1024x1024).');
