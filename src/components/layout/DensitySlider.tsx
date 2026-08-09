import type { ChangeEvent } from "react";
import { Slider } from "../ui/Slider";
import type { Density } from "../../types";

export interface DensitySliderProps {
  value: Density;
  onChange: (value: Density) => void;
  disabled?: boolean;
  className?: string;
  label?: string;
}

const densityValues: readonly Density[] = ["compact", "comfortable", "large"];
const densityLabels: Record<Density, string> = {
  compact: "Compact",
  comfortable: "Comfortable",
  large: "Large",
};

export function DensitySlider({ value, onChange, disabled = false, className, label = "Density" }: DensitySliderProps) {
  const index = Math.max(0, densityValues.indexOf(value));

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = densityValues[Number(event.currentTarget.value)];
    if (nextValue) {
      onChange(nextValue);
    }
  };

  return (
    <Slider
      className={className}
      label={label}
      valueLabel={densityLabels[value]}
      value={index}
      min={0}
      max={densityValues.length - 1}
      step={1}
      onChange={handleChange}
      aria-label={label}
      disabled={disabled}
    />
  );
}
