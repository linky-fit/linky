Pod::Spec.new do |s|
  s.name           = 'LinkyDistribution'
  s.version        = '1.0.0'
  s.summary        = 'Identifies the distribution of the installed Linky app.'
  s.author         = 'Linky'
  s.homepage       = 'https://linky.fit'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.weak_frameworks = 'MarketplaceKit'
  s.source_files = '**/*.swift'
end
