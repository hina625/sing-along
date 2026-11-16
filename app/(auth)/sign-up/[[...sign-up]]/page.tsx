"use client";

import { SignUp } from "@clerk/nextjs";
import { useState, useEffect } from "react";
import AuthShell, { clerkAppearance } from "@/components/home/AuthShell";

export default function SignUpPage() {
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  if (!isMounted) return null;

  return (
    <AuthShell>
      <SignUp appearance={clerkAppearance} />
    </AuthShell>
  );
}
