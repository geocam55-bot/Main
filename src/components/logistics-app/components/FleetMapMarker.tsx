import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AdvancedMarker, useMap } from '@vis.gl/react-google-maps';

export interface FleetMapMarkerProps {
  position: { lat: number; lng: number };
  title?: string;
  onClick?: () => void;
  zIndex?: number;
  children?: React.ReactNode;
}

function OverlayMapMarker({
  map,
  position,
  title,
  onClick,
  zIndex,
  children,
}: FleetMapMarkerProps & { map: google.maps.Map }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const overlayRef = useRef<google.maps.OverlayView | null>(null);
  const posRef = useRef(position);
  const onClickRef = useRef(onClick);

  posRef.current = position;
  onClickRef.current = onClick;

  useEffect(() => {
    if (!map || typeof window === 'undefined' || !window.google?.maps?.OverlayView) {
      return;
    }

    const el = document.createElement('div');
    el.style.position = 'absolute';
    el.style.transform = 'translate(-50%, -100%)';
    el.style.cursor = onClickRef.current ? 'pointer' : 'default';
    if (title) el.title = title;
    if (typeof zIndex === 'number') el.style.zIndex = String(zIndex);

    const handleClick = (e: MouseEvent) => {
      if (onClickRef.current) {
        e.stopPropagation();
        onClickRef.current();
      }
    };
    el.addEventListener('click', handleClick);

    class ReactOverlayMarker extends window.google.maps.OverlayView {
      onAdd() {
        const panes = this.getPanes();
        if (panes?.overlayMouseTarget) {
          panes.overlayMouseTarget.appendChild(el);
        }
        if (onClickRef.current && typeof window.google.maps.OverlayView.preventMapHitsFrom === 'function') {
          window.google.maps.OverlayView.preventMapHitsFrom(el);
        }
      }

      draw() {
        const projection = this.getProjection();
        if (!projection) return;
        const point = projection.fromLatLngToDivPixel(
          new window.google.maps.LatLng(posRef.current.lat, posRef.current.lng)
        );
        if (point) {
          el.style.left = `${point.x}px`;
          el.style.top = `${point.y}px`;
        }
      }

      onRemove() {
        if (el.parentNode) {
          el.parentNode.removeChild(el);
        }
      }
    }

    const overlay = new ReactOverlayMarker();
    overlay.setMap(map);
    overlayRef.current = overlay;
    setContainer(el);

    return () => {
      el.removeEventListener('click', handleClick);
      overlay.setMap(null);
      overlayRef.current = null;
      setContainer(null);
    };
  }, [map]);

  useEffect(() => {
    if (container) {
      container.style.cursor = onClick ? 'pointer' : 'default';
      if (title !== undefined) container.title = title;
      if (typeof zIndex === 'number') {
        container.style.zIndex = String(zIndex);
      } else {
        container.style.zIndex = '';
      }
    }
  }, [container, onClick, title, zIndex]);

  useEffect(() => {
    if (overlayRef.current) {
      overlayRef.current.draw();
    }
  }, [position.lat, position.lng]);

  if (!container) return null;
  return createPortal(children, container);
}

export default function FleetMapMarker(props: FleetMapMarkerProps) {
  const map = useMap();
  if (!map) return null;

  const mapId = typeof (map as any).get === 'function' ? (map as any).get('mapId') : undefined;
  if (mapId && String(mapId).trim().length > 0) {
    return (
      <AdvancedMarker
        position={props.position}
        title={props.title}
        onClick={props.onClick}
        zIndex={props.zIndex}
      >
        {props.children}
      </AdvancedMarker>
    );
  }

  return <OverlayMapMarker map={map} {...props} />;
}
