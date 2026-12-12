'use client';

import { createContext, useContext } from 'react';

const siteHref = (href: string) => href;
export const FeatureRouteContext = createContext(siteHref);

export function useFeatureHref() {
  return useContext(FeatureRouteContext);
}
