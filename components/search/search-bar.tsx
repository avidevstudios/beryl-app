"use client";

import { useEffect, useState } from "react";
import { Search, Phone, AtSign } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { classifySearchQuery, type SearchQueryKind } from "@/lib/search-query";

interface SearchBarProps {
  onQueryChange: (query: string, kind: SearchQueryKind) => void;
  placeholder?: string;
}

const DEBOUNCE_MS = 350;

export function SearchBar({ onQueryChange, placeholder }: SearchBarProps) {
  const [value, setValue] = useState("");
  const debouncedValue = useDebouncedValue(value, DEBOUNCE_MS);
  const kind = classifySearchQuery(value);

  useEffect(() => {
    onQueryChange(debouncedValue, classifySearchQuery(debouncedValue));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedValue]);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder ?? "Search by username or phone number"}
        className="pl-10 pr-10"
        aria-label="Search by username or phone number"
      />
      {value.length > 0 && kind !== "invalid" && (
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted" title={kind}>
          {kind === "phone" ? <Phone className="h-4 w-4" aria-hidden="true" /> : <AtSign className="h-4 w-4" aria-hidden="true" />}
        </span>
      )}
    </div>
  );
}
