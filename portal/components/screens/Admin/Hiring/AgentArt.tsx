import type { HiringAgentKey } from '@/models/hiring';

/** Each agent's tile colour, also used for its results. */
export const AGENT_COLOR: Record<HiringAgentKey, string> = {
  SCREENING: '#b8a6f4',
  TASK_REVIEW: '#f6b95b',
  WELLFOUND: '#7fd0bb',
};

/** Ink on the coloured tiles; readable on all three. */
export const AGENT_INK = '#14130f';

const ART: Record<HiringAgentKey, JSX.Element> = {
  SCREENING: (
    <>
      <g transform="translate(26 42) rotate(-12)">
        <rect width="74" height="96" rx="10" fill="#9b86e6" />
        <circle cx="37" cy="32" r="15" fill="#7c66cf" />
        <path d="M14 66c4-14 42-14 46 0z" fill="#7c66cf" />
        <rect x="14" y="74" width="46" height="5" rx="2.5" fill="#7c66cf" />
        <rect x="14" y="83" width="30" height="5" rx="2.5" fill="#7c66cf" />
      </g>
      <g transform="translate(138 27) rotate(12)">
        <rect width="74" height="96" rx="10" fill="#9b86e6" />
        <circle cx="37" cy="32" r="15" fill="#7c66cf" />
        <path d="M14 66c4-14 42-14 46 0z" fill="#7c66cf" />
        <rect x="14" y="74" width="46" height="5" rx="2.5" fill="#7c66cf" />
        <rect x="14" y="83" width="30" height="5" rx="2.5" fill="#7c66cf" />
      </g>
      <g transform="translate(82 24) rotate(0)">
        <rect width="74" height="96" rx="10" fill="#fbf9ff" />
        <circle cx="37" cy="32" r="15" fill="#c9bcf5" />
        <path d="M14 66c4-14 42-14 46 0z" fill="#c9bcf5" />
        <rect x="14" y="74" width="46" height="5" rx="2.5" fill="#ddd5fa" />
        <rect x="14" y="83" width="30" height="5" rx="2.5" fill="#ddd5fa" />
      </g>
      <path
        d="M160 116l24 22"
        stroke="#14130f"
        strokeWidth="13"
        strokeLinecap="round"
      />
      <circle
        cx="142"
        cy="98"
        r="27"
        fill="#e9e3fd"
        stroke="#14130f"
        strokeWidth="8"
      />
      <path
        d="M130 98l9 9 16-18"
        fill="none"
        stroke="#14130f"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  TASK_REVIEW: (
    <>
      <rect x="72" y="26" width="106" height="124" rx="12" fill="#d98a25" />
      <rect x="64" y="20" width="106" height="130" rx="12" fill="#fffaf1" />
      <rect x="92" y="11" width="50" height="20" rx="8" fill="#14130f" />
      <circle cx="88" cy="54" r="8" fill="#f2a541" />
      <path
        d="M84 54l3 3 5-6"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="103" y="51" width="50" height="6" rx="3" fill="#f6dcb4" />
      <circle cx="88" cy="80" r="8" fill="#f2a541" />
      <path
        d="M84 80l3 3 5-6"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="103" y="77" width="50" height="6" rx="3" fill="#f6dcb4" />
      <circle cx="88" cy="106" r="8" fill="#f2a541" />
      <path
        d="M84 106l3 3 5-6"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="103" y="103" width="50" height="6" rx="3" fill="#f6dcb4" />
      <circle cx="172" cy="104" r="33" fill="#14130f" />
      <circle
        cx="172"
        cy="104"
        r="25"
        fill="none"
        stroke="#5a4a30"
        strokeWidth="5"
      />
      <path
        d="M172 79a25 25 0 1 1 -23.800 17.300"
        fill="none"
        stroke="#f6b95b"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M172 91l4 8.200 9 1.300-6.500 6.400 1.500 9-8-4.300-8 4.300 1.500-9-6.500-6.400 9-1.300z"
        fill="#fffaf1"
      />
    </>
  ),
  WELLFOUND: (
    <>
      <g transform="translate(58 14) scale(.72)">
        <g transform="translate(0 0) rotate(-8)">
          <rect width="74" height="96" rx="10" fill="#f2fffb" />
          <circle cx="37" cy="32" r="15" fill="#8fd3c1" />
          <path d="M14 66c4-14 42-14 46 0z" fill="#8fd3c1" />
          <rect x="14" y="74" width="46" height="5" rx="2.5" fill="#c5ebe0" />
          <rect x="14" y="83" width="30" height="5" rx="2.5" fill="#c5ebe0" />
        </g>
      </g>
      <g transform="translate(120 6) scale(.72)">
        <g transform="translate(0 0) rotate(7)">
          <rect width="74" height="96" rx="10" fill="#4fa38e" />
          <circle cx="37" cy="32" r="15" fill="#3a8672" />
          <path d="M14 66c4-14 42-14 46 0z" fill="#3a8672" />
          <rect x="14" y="74" width="46" height="5" rx="2.5" fill="#3a8672" />
          <rect x="14" y="83" width="30" height="5" rx="2.5" fill="#3a8672" />
        </g>
      </g>
      <path
        d="M34 92h46l10 18h60l10-18h46v46a12 12 0 0 1-12 12H46a12 12 0 0 1-12-12z"
        fill="#14130f"
      />
      <path
        d="M120 116v22m-10-9l10 10 10-10"
        fill="none"
        stroke="#7fd0bb"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
};

/** The drawing on an agent's tile. */
export const AgentArt = ({ agent }: { agent: HiringAgentKey }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 240 150"
    className="pointer-events-none h-[132px] w-full xl:h-[160px]"
  >
    {ART[agent]}
  </svg>
);
