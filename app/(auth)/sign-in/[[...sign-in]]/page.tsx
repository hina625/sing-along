"use client";

import { SignIn } from "@clerk/nextjs";
import { useState, useEffect } from "react";
import AuthShell, { clerkAppearance } from "@/components/home/AuthShell";

export default function SignInPage() {
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  if (!isMounted) return null;

  return (
    <AuthShell>
      <SignIn appearance={clerkAppearance} />
    </AuthShell>
  );
}
