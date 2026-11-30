const { withPlausibleProxy } = require('next-plausible');

module.exports = withPlausibleProxy()({
  reactStrictMode: true,
  images: {
    domains: ['cms-backend.staging.autonolas.tech', 'cms-backend.autonolas.tech', 'localhost'],
  },
  // outputFileTracingRoot: pin the workspace root so Next doesn't climb up
  // and pick up an unrelated parent yarn.lock (see Next 15 workspace-root
  // inference warning).
  outputFileTracingRoot: __dirname,
  // Graduated from `experimental` to stable in Next 15.
  outputFileTracingIncludes: {
    '/api/og/[[...slug]]': ['./public/fonts/**', './public/images/og/**'],
  },
  experimental: {
    scrollRestoration: true,
    optimizePackageImports: ['lodash'],
  },
  async redirects() {
    return [
      // `/index` answers 200 with the homepage's exact head, so crawlers
      // report the pair as duplicate title and description.
      {
        source: '/index',
        destination: '/',
        permanent: false,
      },
      {
        source: '/articles',
        destination: '/blog',
        permanent: true,
      },
      {
        source: '/education-articles',
        destination: '/blog',
        permanent: true,
      },
      // The four CMS education articles were orphaned: `/learn` already
      // redirects and nothing links to them, so they only reached crawlers,
      // where they shared one meta description.
      {
        source: '/learn/education-articles/:path*',
        destination: '/blog',
        permanent: true,
      },
      {
        source: '/poaa-whitepaper.pdf',
        destination: '/whitepaper',
        permanent: true,
      },
      {
        source: '/explore',
        destination: '/agents',
        permanent: true,
      },
      {
        source: '/explorer',
        destination: '/agent-economies/explorer',
        permanent: true,
      },
      {
        source: '/dev-rewards',
        destination: '/build',
        permanent: true,
      },
      {
        source: '/agent-economies/optimus',
        destination: '/agent-economies/babydegen',
        permanent: true,
      },
      {
        source: '/bonds',
        destination: '/bond',
        permanent: true,
      },
      {
        source: '/bottle',
        destination: '/',
        permanent: true,
      },
      {
        source: '/ea-agentsfun',
        destination: 'https://www.pearl.you/',
        permanent: true,
      },
      {
        source: '/ea-all',
        destination: 'https://www.pearl.you/',
        permanent: true,
      },
      {
        source: '/ea-modius',
        destination: 'https://www.pearl.you/',
        permanent: true,
      },
      {
        source: '/pearl',
        destination: 'https://www.pearl.you/',
        permanent: true,
      },
      {
        source: '/agents/predict',
        destination: '/agents/omenstrat',
        permanent: false,
      },
      {
        source: '/agents/prediction-agents',
        destination: '/agents/omenstrat',
        permanent: false,
      },
      {
        source: '/agents/optimus',
        destination: '/agents/babydegen',
        permanent: true,
      },
      {
        source: '/agents/optimus-agent',
        destination: '/agents/babydegen',
        permanent: true,
      },
      {
        source: '/agents/modius-agent',
        destination: '/agents/babydegen',
        permanent: true,
      },
      {
        source: '/agents/mech',
        destination: '/agents/ai-mechs',
        permanent: true,
      },
      // Retired agents: their pages are gone and /deprecated-usecases lists them.
      ...[
        '/agents/agentsfun',
        '/agent-economies/agentsfun',
        '/agents/shorts',
        '/agents/autonomous-keeper-service',
        '/agents/price-oracle',
        '/agents/ml-apy-prediction-oracle',
        '/agents/autonomous-fund',
        '/agents/governatooorr',
        '/agents/el-collectooorr',
        '/agents/olas-messaging',
      ].map((source) => ({ source, destination: '/deprecated-usecases', permanent: true })),
      {
        source: '/academy',
        destination: '/404',
        permanent: false,
      },
      {
        source: '/protocol',
        destination: '/stack',
        permanent: true,
      },
      {
        source: '/learn',
        destination: '/agents',
        permanent: true,
      },
      {
        source: '/brand-and-press-kit',
        destination:
          'https://github.com/contentwillvary/brand-and-press-kit-olas/blob/main/README.md',
        permanent: false,
      },
      {
        source: '/services/predict',
        destination: '/agent-economies/predict',
        permanent: true,
      },
      // old tokenomics app redirects
      {
        source: '/services/:path*',
        destination: '/agents/:path*',
        permanent: true,
      },
      // previously /services but renamed /agents
      {
        source: '/dev-incentives',
        destination: 'https://build.olas.network/dev-incentives',
        permanent: true,
      },
      {
        source: '/donate',
        destination: 'https://govern.olas.network/donate',
        permanent: true,
      },
      {
        source: '/bonding-products',
        destination: 'https://bond.olas.network/bonding-products',
        permanent: true,
      },
      {
        source: '/manage-solana-products',
        destination: 'https://bond.olas.network/manage-solana-liquidity',
        permanent: true,
      },
      {
        source: '/manage-solana-liquidity',
        destination: 'https://bond.olas.network/manage-solana-liquidity',
        permanent: true,
      },
      {
        source: '/my-bonds',
        destination: 'https://bond.olas.network/my-bonds',
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none';",
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
        ],
      },
      {
        source: '/:all*(svg|jpg|jpeg|png|gif|ico|css|js|mov|mp4)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=31536000, must-revalidate',
          },
        ],
      },
    ];
  },
});
