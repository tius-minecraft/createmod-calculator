import { Component, inject } from '@angular/core';
import { ActivationStart, Router, RouterOutlet } from '@angular/router';
import { HeaderComponent } from './header/header.component';
import { CalculatorService } from './calculator/calculator.service';
import { TooltipDirective } from './tooltip';
import { PonderDisclosureComponent } from './create/ponder-disclosure.component';
import { TAB_PONDERS } from './create/ponder-tabs';
import { FARMS_TAB, PLANNER_TAB, PONDER_TAB } from './create/calculator-tabs';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, HeaderComponent, TooltipDirective, PonderDisclosureComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly tabPonders = TAB_PONDERS;
  readonly wideTabs = [PLANNER_TAB.id, FARMS_TAB.id, PONDER_TAB.id];
  private readonly calculatorService = inject(CalculatorService);
  private readonly router = inject(Router);

  ngOnInit() {
    this.router.events.subscribe(event => {
      if (event instanceof ActivationStart) {
        const id = event.snapshot.url[0]?.path;
        if (id && this.calculatorService.getCalculator(id)) {
          this.calculatorService.setSelectedCalculator(id);
        }
      }
    });
  }

  get calculator() {
    return this.calculatorService.getSelectedCalculator();
  }
}
