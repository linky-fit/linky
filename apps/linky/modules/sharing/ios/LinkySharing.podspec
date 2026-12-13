Pod::Spec.new do |s|
  s.name           = 'LinkySharing'
  s.version        = '1.0.0'
  s.summary        = 'Shares to Linky conversations.'
  s.author         = 'Linky'
  s.homepage       = 'https://linky.fit'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'Intents'
  s.source_files = '**/*.swift'
end
