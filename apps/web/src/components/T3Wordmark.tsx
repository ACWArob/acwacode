import type { SVGProps } from "react";

/** The kotrai north-star K, in the surrounding text color. */
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="18 18 100 100" xmlns="http://www.w3.org/2000/svg">
      <g stroke="currentColor" strokeWidth="6" fill="none">
        <path d="M42 28V106M42 70L70 50L96 30M42 70L72 88L98 108" />
      </g>
      <g fill="currentColor">
        <circle cx="42" cy="28" r="7" />
        <circle cx="42" cy="106" r="7" />
        <circle cx="96" cy="30" r="7" />
        <circle cx="98" cy="108" r="7" />
        <path d="M42 46Q42 70 66 70Q42 70 42 94Q42 70 18 70Q42 70 42 46Z" />
      </g>
    </svg>
  );
}
