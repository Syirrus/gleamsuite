"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useAssistant } from "@/components/assistant/context";

/** Opens the search page with the box and all topics in front, whatever was open there. */
export function ToTopics() {
  const router = useRouter();
  const { home } = useAssistant();
  React.useEffect(() => {
    home();
    router.replace("/search");
  }, [home, router]);
  return null;
}
