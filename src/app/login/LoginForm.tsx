"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState, useState } from "react";
import { EyeOff } from "lucide-react";
import { signIn, type SignInState } from "./actions";

const initialState: SignInState = { error: null };

const NOT_SET_UP = "Your account is not set up yet. Contact the System Administrator.";

const LABEL_CLS = "text-[11.2px] font-bold tracking-[0.672px] text-text-secondary uppercase";
const INPUT_CLS =
  "h-10 w-full rounded-[6px] border border-border-soft bg-surface-white pl-[39.4px] text-[14.1px] text-text-primary placeholder:text-text-muted transition focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20 focus:outline-none";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(signIn, initialState);
  const [showPassword, setShowPassword] = useState(false);
  const params = useSearchParams();

  // The proxy sends signed-in users with no role here with ?error=no-account.
  const message =
    state.error ?? (params.get("error") === "no-account" ? NOT_SET_UP : null);

  return (
    <form action={formAction} className="focus-scope flex flex-col" noValidate>
      <div className="flex flex-col gap-1 pb-5">
        <h2 className="text-[23.2px] font-bold tracking-[-0.464px] text-brand-primary">
          Sign In
        </h2>
        <p className="text-[13.1px] text-text-secondary">
          Please enter your FSD credentials to access your account
        </p>
      </div>

      <div className="flex flex-col gap-[13.6px]">
        {message && (
          <p
            role="alert"
            className="border-border-warning bg-surface-warning-strong text-text-warning rounded-[6px] border px-3 py-2 text-[12.5px]"
          >
            {message}
          </p>
        )}

        <div className="flex flex-col gap-[5.59px]">
          <label htmlFor="email" className={LABEL_CLS}>
            Email Address
          </label>
          <div className="relative">
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="officer@caritas.mnl"
              className={`${INPUT_CLS} pr-[14.6px]`}
            />
            <Image
              src="/login/icon-mail.svg"
              alt=""
              width={16}
              height={16}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
            />
          </div>
        </div>

        <div className="flex flex-col gap-[5.59px]">
          <div className="flex items-center justify-between">
            <label htmlFor="password" className={LABEL_CLS}>
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-[12px] font-semibold text-brand-primary hover:underline"
            >
              Forgot?
            </Link>
          </div>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              placeholder="Enter your password"
              className={`${INPUT_CLS} pr-11`}
            />
            <Image
              src="/login/icon-lock.svg"
              alt=""
              width={16}
              height={16}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
            />
            <button
              type="button"
              onClick={() => setShowPassword((shown) => !shown)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute top-1/2 right-[12.25px] flex -translate-y-1/2 cursor-pointer items-center rounded-[4px] p-[3px] text-text-secondary hover:bg-surface-soft-hover"
            >
              {showPassword ? (
                <EyeOff className="size-4" aria-hidden="true" />
              ) : (
                <Image src="/login/icon-eye.svg" alt="" width={16} height={16} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={pending}
          className="flex h-10 w-full cursor-pointer items-center justify-center gap-[6.39px] rounded-[6px] bg-brand-primary text-[14.1px] font-semibold text-white transition hover:bg-brand-primary/90 disabled:cursor-not-allowed disabled:opacity-70"
        >
          {pending ? "Signing in..." : "Sign In"}
          {!pending && (
            <Image src="/login/icon-arrow.svg" alt="" width={16} height={16} aria-hidden="true" />
          )}
        </button>
      </div>
    </form>
  );
}
