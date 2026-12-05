Pod::Spec.new do |s|
  s.name           = 'Beacon'
  s.version        = '1.0.0'
  s.summary        = 'The Bluetooth beacon that tells mutual contacts nearby the user is there.'
  s.author         = 'Linky'
  s.homepage       = 'https://linky.fit'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
