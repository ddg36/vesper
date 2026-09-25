import { ChartContainer, CartesianGrid, XAxis, Bar, ChartTooltip, ChartLegend, BarChart, ChartTooltipContent, ChartLegendContent } from './Chart.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const chartData = [
  { month: 'January', desktop: 186, mobile: 80 },
  { month: 'February', desktop: 305, mobile: 200 },
  { month: 'March', desktop: 237, mobile: 120 },
  { month: 'April', desktop: 73, mobile: 190 },
  { month: 'May', desktop: 209, mobile: 130 },
  { month: 'June', desktop: 214, mobile: 140 },
];

const chartConfig = {
  desktop: { label: 'Desktop', color: '#8b5cf6' },
  mobile: { label: 'Mobile', color: '#22d3ee' },
};

export function Demo() {
  return <Stack>
      <ChartContainer config={chartConfig} className="vesper-chart-demo">
        <BarChart data={chartData}>
          <CartesianGrid />
          <XAxis dataKey="month" tickMargin={10} tickFormatter={v => v.slice(0, 3)} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="desktop" radius={4}  />
          <Bar dataKey="mobile" radius={4}  />
        </BarChart>
      </ChartContainer>
    </Stack>
  ;
}
