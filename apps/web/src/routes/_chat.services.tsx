import { createFileRoute } from "@tanstack/react-router";

import { ServicesPage } from "../components/portler/ServicesPage";

export const Route = createFileRoute("/_chat/services")({ component: ServicesPage });
