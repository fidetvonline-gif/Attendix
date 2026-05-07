import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Download, X, Smartphone } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export default function PWAInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const isDismissed = localStorage.getItem('pwa_install_dismissed');
    
    const handler = (e: any) => {
      // Prevent Chrome 67 and earlier from automatically showing the prompt
      e.preventDefault();
      // Stash the event so it can be triggered later.
      setDeferredPrompt(e);
      
      // Delay prompt until the user has interacted or spent some time
      if (!isDismissed) {
        setTimeout(() => {
          setIsVisible(true);
        }, 15000); // 15 seconds delay
      }
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Check if already installed
    if (window.matchMedia('(display-mode: standalone)').matches) {
      setIsVisible(false);
    }

    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    
    // Show the install prompt
    deferredPrompt.prompt();
    
    // Wait for the user to respond to the prompt
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`User response to the install prompt: ${outcome}`);
    
    // We've used the prompt, and can't use it again, throw it away
    setDeferredPrompt(null);
    setIsVisible(false);
  };
  
  const handleDismiss = () => {
    setIsVisible(false);
    localStorage.setItem('pwa_install_dismissed', 'true');
  };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 100, opacity: 0 }}
          className="fixed bottom-4 left-4 right-4 z-[100] md:left-auto md:right-4 md:w-96"
        >
          <Card className="border-none shadow-2xl bg-white text-neutral-900 overflow-hidden border border-neutral-200">
            <CardContent className="p-4">
              <div className="flex items-start gap-4">
                <div className="bg-primary/10 p-2 rounded-xl text-primary mt-0.5">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div className="flex-1 space-y-1">
                  <h3 className="font-bold text-sm">Install Attendix App</h3>
                  <p className="text-xs text-muted-foreground">
                    Add Attendix to your device for offline support and faster access.
                  </p>
                  <div className="flex items-center gap-2 pt-2">
                    <Button 
                      size="sm" 
                      className="h-8 text-xs font-bold rounded-lg"
                      onClick={handleInstall}
                    >
                      <Download className="w-3 h-3 mr-1" />
                      Install
                    </Button>
                    <Button 
                      size="sm" 
                      variant="ghost" 
                      className="h-8 text-xs font-bold rounded-lg text-neutral-500 hover:text-neutral-900"
                      onClick={handleDismiss}
                    >
                      Not now
                    </Button>
                  </div>
                </div>
                <button 
                  onClick={handleDismiss}
                  className="text-neutral-400 hover:text-neutral-900 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
