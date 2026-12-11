import { CatalogueModels, Recommendations, RoutingRules } from "@/components/security/catalogue";
import { PageHeader } from "@/components/section";

export const metadata = {
  title: "Models and routing — Saros",
  description: "The routing rules calls follow, a dry run of a change over recorded calls, recommendations, and the catalogue's models with whether calls may use each one now.",
};

export default function CataloguePage() {
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader title="Models and routing">Which model each call goes to, and which models calls may use now.</PageHeader>
      <RoutingRules />
      <Recommendations />
      <CatalogueModels />
    </div>
  );
}
