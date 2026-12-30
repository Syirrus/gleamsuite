import { Wrench } from "lucide-react";
import { FIX_ASK } from "@gleamsuite/core";
import "./code.css";

/** A mistake that went back to the assistant, in place of a question nobody typed. */
export const Fixing = ({ ask }: { ask: string }) => (
  <p className="code-fixing">
    <Wrench size={16} strokeWidth={1.75} /> <span>To fix: {ask.slice(FIX_ASK.length)}</span>
  </p>
);
