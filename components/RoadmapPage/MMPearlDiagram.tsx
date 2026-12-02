import { PEARL_YOU_URL_WITH_UTM_SOURCE } from 'common-util/constants';
import { SubsiteLink } from 'components/ui/typography';
import Image from 'next/image';
import Link from 'next/link';
import { OlasToken, OlasTokenCard } from './OlasToken';

const InfoBlock = ({ imgSrc, title, className, children }) => (
  <div className={`flex flex-col max-sm:place-items-center lg:max-w-[250px] ${className}`}>
    <Image
      src={`/images/roadmap-page/${imgSrc}`}
      alt={title}
      width={78}
      height={78}
      className="mb-6"
    />
    <h5 className="mb-4 text-lg font-semibold">{title}</h5>
    <div>{children}</div>
  </div>
);

export const MMPearlDiagram = () => (
  <div className="mt-12">
    {/* Tablet: the image sits above the text columns, with the card under it. */}
    <div className="max-md:hidden lg:hidden mb-12 flex flex-col items-center gap-6">
      <div className="roadmap-art-inline roadmap-bg">
        <div className="roadmap-ring-centre">
          <div className="absolute -top-[39px] left-0 -translate-x-1/2 w-max">
            <OlasToken cardClassName="hidden" />
          </div>
        </div>
      </div>
      <OlasTokenCard />
    </div>
    <div className="max-w-[1320px] max-xl:gap-12 w-full mx-auto flex max-md:flex-col flex-row justify-between mb-12 max-sm:px-6">
      <InfoBlock
        imgSrc="pearl.png"
        title="Pearl — The “AI Agent App Store”"
        className="md:max-xl:ml-12"
      >
        <p className="mb-3">
          Onchain work takes many steps, and one wrong step can cost you.{' '}
          <SubsiteLink
            href={`${PEARL_YOU_URL_WITH_UTM_SOURCE}&utm_campaign=roadmap&utm_content=roadmap-link`}
          >
            Pearl
          </SubsiteLink>{' '}
          gives you an AI agent you own to handle them, within the limits you set. Pearl Connect
          gives your own coding agent a wallet, and olas-ocb-agent, in beta, is one agent for many
          onchain tasks.
        </p>
        <p className="mb-3">
          Next, the aim is for olas-ocb-agent to learn more skills, run on open models tuned for
          onchain work, and let you fund your agent with fiat.
        </p>
        <p className="max-sm:mb-12">
          Looking ahead, the aim is for Pearl to be your onchain agent for all needs: you ask in
          simple words, and you stay in control of your funds.
        </p>
      </InfoBlock>

      {/* Same box as the roadmap image, so the token's logo sits on the centre of its rings. */}
      <div className="max-lg:hidden roadmap-art z-20 pointer-events-none">
        <div className="roadmap-ring-centre">
          <div className="absolute -top-[39px] left-0 -translate-x-1/2 w-max pointer-events-auto">
            {/* Below 1280px the card would cover the bottom labels; index.tsx puts it under the image. */}
            <OlasToken cardClassName="max-xl:hidden" />
          </div>
        </div>
      </div>

      <InfoBlock
        imgSrc="mech-marketplace.png"
        title="Mech Marketplace — The “AI Agent Bazaar”"
        className="md:max-xl:mr-12"
      >
        <p className="mb-3">
          <Link className="text-purple-700 hover:text-purple-800" href="/mech-marketplace">
            Mech Marketplace
          </Link>{' '}
          offers a two-sided bazaar where businesses can monetize their AI agent by offering their
          services — or hire other agents’ services — to power their own software.
        </p>
        <p className="mb-3">
          Support for ERC-8004: Trustless Agents and x402 helps agents access low-latency off-chain
          services, including services outside the Olas ecosystem. Next up, native x402 support
          further streamlines those exchanges and expands composability.
        </p>
        <p>
          Mid-term, the Marketplace is designed to let any agent access on-chain or off-chain
          capabilities with a single signature, supported by MCP integration and other tooling that
          keeps the bazaar open to all.
        </p>
      </InfoBlock>
    </div>
  </div>
);
