import * as Tooltip from '@radix-ui/react-tooltip';
import { cn } from 'lib/utils';
import Image from 'next/image';
import { useRef, useState } from 'react';

// Default size sits in page heroes and agent sections, small size on cards.
const STATUS_TAGS = {
  legacy: {
    alt: 'Legacy',
    hint: [
      'This agent still works and you can run it in Pearl.',
      "It's no longer actively developed.",
    ],
    default: { src: '/images/agents/legacy-tag.svg', width: 79, height: 35 },
    small: { src: '/images/agents/legacy-tag-small.svg', width: 67, height: 26 },
  },
  retired: {
    alt: 'Retired',
    hint: null,
    default: { src: '/images/agents/retired-tag.svg', width: 80, height: 35 },
    small: { src: '/images/agents/retired-tag-small.svg', width: 67, height: 26 },
  },
  deprecated: {
    alt: 'Deprecated',
    hint: null,
    default: { src: '/images/agents/deprecated-tag.svg', width: 113, height: 32 },
    small: { src: '/images/agents/deprecated-tag-small.svg', width: 98, height: 26 },
  },
};

type StatusTagProps = {
  status: keyof typeof STATUS_TAGS;
  size?: 'default' | 'small';
  className?: string;
};

export const StatusTag = ({ status, size = 'default', className }: StatusTagProps) => {
  const [open, setOpen] = useState(false);
  const wasOpen = useRef(false);
  const { alt, hint } = STATUS_TAGS[status];
  const { src, width, height } = STATUS_TAGS[status][size];
  const image = <Image src={src} alt={alt} width={width} height={height} />;

  if (!hint) return <span className={cn('inline-flex w-fit', className)}>{image}</span>;

  // Opens on hover, and a tap toggles it. Radix closes the tooltip on pointer down,
  // so the state is read before that. The tap is kept from following the link when
  // the tag sits inside a clickable card.
  const handlePointerDown = () => {
    wasOpen.current = open;
  };
  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    setOpen(!wasOpen.current);
  };

  return (
    <Tooltip.Provider>
      <Tooltip.Root delayDuration={0} open={open} onOpenChange={setOpen}>
        <Tooltip.Trigger asChild onPointerDown={handlePointerDown} onClick={handleClick}>
          <span className={cn('inline-flex w-fit', className)}>{image}</span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            className="z-50 w-max max-w-[calc(100vw-2rem)] p-3 text-sm font-normal bg-white border rounded-lg shadow-lg shadow-gray-500/10 mb-1"
          >
            {hint.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
};
