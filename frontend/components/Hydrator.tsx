'use client';

import { useEffect, useState, ReactNode } from 'react';

interface HydratorProps {
  children: ReactNode;
  fallback?: ReactNode;
}

/**
 * Hydrator HOC to prevent hydration mismatches
 *
 * This component ensures that children only render on the client-side
 * after hydration is complete, preventing any SSR/CSR mismatches.
 *
 * Usage:
 * ```tsx
 * <Hydrator fallback={<Loading />}>
 *   <YourComponent />
 * </Hydrator>
 * ```
 */
export default function Hydrator({ children, fallback = null }: HydratorProps) {
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    setIsHydrated(true);
  }, []);

  if (!isHydrated) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}

/**
 * Higher-Order Component version of Hydrator
 *
 * Wraps a component to ensure it only renders after hydration
 *
 * Usage:
 * ```tsx
 * const HydratedComponent = withHydration(MyComponent);
 * ```
 */
export function withHydration<P extends object>(
  Component: React.ComponentType<P>,
  fallback?: ReactNode
) {
  return function HydratedComponent(props: P) {
    const [isHydrated, setIsHydrated] = useState(false);

    useEffect(() => {
      setIsHydrated(true);
    }, []);

    if (!isHydrated) {
      return <>{fallback}</>;
    }

    return <Component {...props} />;
  };
}
