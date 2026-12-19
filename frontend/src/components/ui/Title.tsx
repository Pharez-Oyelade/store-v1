import React from "react";
import Eyebrow from "./Eyebrow";

interface TitleProps {
  as?: "h1" | "h2";
  eyebrowTitle: string;
  headingStart: string;
  headingSpan?: string;
  headingEnd?: string;
  text?: string;
}

export const Title = ({
  as = "h2",
  eyebrowTitle,
  headingStart,
  headingSpan,
  headingEnd,
  text,
}: TitleProps) => {
  const Heading = as;
  return (
    <div className="space-y-2 md:space-y-3 max-w-4xl">
      <Eyebrow title={eyebrowTitle} />
      <Heading className="font-bold text-3xl md:text-7xl tracking-tighter">
        {headingStart}{" "}
        <span className="text-accent-600 font-cursive text-5xl md:text-8xl">
          {headingSpan}
        </span>{" "}
        {headingEnd && <span>{headingEnd}</span>}{" "}
      </Heading>
      {text && <p className="max-w-3xl text-sm md:text-base">{text}</p>}
    </div>
  );
};
