import { apiGet } from "@/lib/api-client"

export type DesktopCatalogModel = {
  id: string
  label: string
  max_input_tokens: number
  max_output_tokens: number
}

export type DesktopCatalogProvider = {
  id: string
  label: string
  default_model: string
  models: DesktopCatalogModel[]
}

export type DesktopModelCatalog = {
  version: number
  providers: DesktopCatalogProvider[]
}

export async function getDesktopModelCatalog(): Promise<DesktopModelCatalog> {
  return apiGet<DesktopModelCatalog>(
    "/desktop/model-catalog",
    undefined,
    { skipAuth: true },
  )
}

export const modelCatalogApi = {
  getDesktopModelCatalog,
}
