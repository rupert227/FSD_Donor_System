import { Suspense } from "react";
import Image from "next/image";
import { Poppins } from "next/font/google";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in - Caritas Manila FSD Donor System" };

// The sign-in screen uses Poppins, as in the Figma prototype (01_Authentication_Sign-in)
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "600", "700"] });

// Two soft glows over the brand color, as in the prototype
const BRANDING_BG =
  "radial-gradient(539px 500px at 44.95px 82.51px, rgba(170,40,40,0.35) 0%, rgba(170,40,40,0) 40%), " +
  "radial-gradient(539px 500px at 404.57px 330.05px, rgba(50,6,6,0.5) 0%, rgba(50,6,6,0) 50%), " +
  "var(--brand-primary)";

export default function LoginPage() {
  return (
    <main
      className={`${poppins.className} flex min-h-screen items-center justify-center bg-content-background p-4`}
    >
      <div className="flex w-full max-w-[900px] flex-col overflow-hidden rounded-[10px] border border-border-soft bg-surface-white shadow-soft md:min-h-[413px] md:flex-row">
        {/* Left: branding */}
        <section
          className="flex flex-col gap-8 px-9 py-10 text-white md:w-[409.5px] md:shrink-0 md:gap-10 md:pt-[98px] md:pb-10"
          style={{ background: BRANDING_BG }}
        >
          <div className="flex items-center gap-[10.5px]">
            <div className="flex h-[41px] w-[42px] shrink-0 items-center justify-center rounded-[6px] bg-white/15">
              <Image
                src="/login/caritas-mark.png"
                alt="Caritas Manila logo"
                width={41}
                height={41}
                className="size-[41px] object-cover"
                priority
              />
            </div>
            <div>
              <p className="text-[20px] leading-[24px] font-bold">Caritas Manila</p>
              <p className="text-[12px] tracking-[0.72px] uppercase opacity-80">
                FSD Donor System
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-[7.35px]">
            <h1 className="text-[21.6px] leading-[27px] font-semibold">
              Stewardship &amp; Donor Care
            </h1>
            <p className="max-w-[340px] text-[13.6px] leading-[19.72px] opacity-[0.88]">
              Optimized workflows for Donor Conversion, Retention outreach, and Care
              division operations.
            </p>
          </div>
        </section>

        {/* Right: form */}
        <section className="flex flex-1 flex-col justify-center px-8 py-7">
          {/* useSearchParams needs a Suspense boundary with Cache Components. */}
          <Suspense>
            <LoginForm />
          </Suspense>
        </section>
      </div>
    </main>
  );
}
