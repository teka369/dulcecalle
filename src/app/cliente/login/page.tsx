import { CustomerLoginForm } from "@/components/customer/CustomerLoginForm";
import { PlatformLogo } from "@/components/brand/PlatformLogo";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";

export default function CustomerLoginPage() {
  return (
    <div className="flex flex-col">
      <HeroBlock
        size="tall"
        title={
          // Before login the store is unknown → the platform brand above the heading.
          <span className="flex flex-col items-start gap-4">
            <span data-testid="login-logo" className="inline-flex">
              <PlatformLogo surface="hero" compactHeight={44} lockupWidth={360} />
            </span>
            <span className="font-[family-name:var(--font-display)]">Portal de clientes</span>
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
