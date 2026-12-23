import { createFileRoute } from "@tanstack/react-router";

import { ColorsLightsSettings } from "../components/settings/ColorsLightsSettings";

export const Route = createFileRoute("/_chat/settings/colors-lights")({
  component: ColorsLightsSettings,
});
