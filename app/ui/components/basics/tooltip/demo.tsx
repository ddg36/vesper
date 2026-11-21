import { Button } from '/ui/components/basics/button/Button.tsx';
import { Tooltip, TooltipTrigger, TooltipContent } from './Tooltip.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Row gap={6} style="padding:24px 0;">
      <Tooltip>
        <TooltipTrigger>
          <Button variant="outline">Hover me</Button>
        </TooltipTrigger>
        <TooltipContent>Add to favorites</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger>
          <Button variant="outline" size="sm">Below</Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Tooltip below</TooltipContent>
      </Tooltip>
    </Row>;
}
