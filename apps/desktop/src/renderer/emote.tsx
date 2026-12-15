import React from "react";
import { expressions } from "../expressions";

export function Emote({ value }: { value: string }) {
  const art = expressions[value];
  if (!art) return <>{value}</>;
  return <span className="emote" title={art[0]} role="img" aria-label={art[0]}>
    <span className="emote-code">{value}</span>
    <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: art[1] }}/>
  </span>;
}
const split = new RegExp("(" + Object.keys(expressions).join("|") + ")", "gu");
export const MessageText = React.memo(function MessageText({ text }: { text?: string | undefined }) {
  if (!text) return null;
  return <>{text.split(split).map((part,i) => i % 2 ? <Emote key={i} value={part}/> : part)}</>;
});
