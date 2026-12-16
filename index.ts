import { registerRootComponent } from 'expo';

// La tâche GPS doit être enregistrée avant tout, y compris quand iOS relance l'appli en arrière-plan.
import './src/locationTask';
import App from './App';

registerRootComponent(App);
