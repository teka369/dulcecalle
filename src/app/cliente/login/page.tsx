import { CustomerLoginForm } from "@/components/customer/CustomerLoginForm";
import { BrandLogo } from "@/components/account/BrandLogo";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { GENERIC_APP_NAME } from "@/domain/branding/branding";

export default function CustomerLoginPage() {
  return (
    <div className="flex flex-col">
      <HeroBlock
        size="tall"
        title={
          // B1: before login the store is unknown → generic identity (decorative: the h1 names it).
          <span className="flex flex-col items-start gap-4">
            <span data-testid="login-logo" className="inline-flex">
              <BrandLogo business={null} size={72} decorative />
            </span>
            <span className="font-[family-name:var(--font-display)]">{GENERIC_APP_NAME}</span>
          </span>
        }
        subtitle="Consulta tu saldo y tus movimientos."
      />
      <Sheet>
        <CustomerLoginForm showBack />
      </Sheet>
    </div>
  );
}
